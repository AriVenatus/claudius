// Property model: opt-in gate, /vergiss and who may delete whose data.
// Runs the project's real Memory and canManageUser on a fresh in-memory SQLite per step.
//   node --import tsx verify/privacy.check.mjs
import { openDb } from '../src/db/index.ts';
import { HashEmbedder } from '../src/embeddings.ts';
import { Memory } from '../src/memory.ts';
import { canManageUser } from '../src/permissions.ts';
import { DEFAULTS } from '../src/settings.ts';

const USERS = ['a', 'b'];
const KINDS = ['message', 'episode', 'profile', 'groupnote'];
const OWNER = 'owner';
const MEMBERS_OF_GUILD = new Set(['a']); // b is not a member of the server where mod is admin
const MEMBERS = {
  a: { userId: 'a', roleIds: [], manageGuild: false },
  b: { userId: 'b', roleIds: [], manageGuild: false },
  mod: { userId: 'mod', roleIds: [], manageGuild: true },
  owner: { userId: OWNER, roleIds: [], manageGuild: false },
};

// State: per user, opted-in flag and whether any row of each kind exists. Plain JSON.
const empty = () => ({ opted: false, message: false, episode: false, profile: false, groupnote: false });
const hasData = (u) => KINDS.some((k) => u[k]);

/** Build a DB that holds exactly this state, run fn on the real Memory, read the state back. */
function run(state, fn) {
  const db = openDb(':memory:');
  const mem = new Memory(db, new HashEmbedder());
  for (const id of USERS) {
    const u = state[id];
    db.prepare('INSERT INTO users(id, opted_in, created_at) VALUES(?,?,0)').run(id, u.opted ? 1 : 0);
    if (u.message) db.prepare("INSERT INTO messages(user_id, guild_id, channel_id, role, content, created_at) VALUES(?, 'g', 'c', 'user', 'x', 0)").run(id);
    if (u.episode) db.prepare('INSERT INTO episodes(user_id, summary, created_at) VALUES(?,?,0)').run(id, 'x');
    if (u.profile) db.prepare("INSERT INTO profiles(user_id, data, updated_at) VALUES(?, '{}', 0)").run(id);
    if (u.groupnote) db.prepare("INSERT INTO group_notes(guild_id, user_id, note, updated_at) VALUES('g', ?, 'x', 0)").run(id);
  }
  fn(mem);
  const count = (tb, id) => db.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE user_id = ?`).get(id).n > 0;
  const out = {};
  for (const id of USERS)
    out[id] = { opted: mem.isOptedIn(id), message: count('messages', id), episode: count('episodes', id), profile: count('profiles', id), groupnote: count('group_notes', id) };
  db.close();
  return out;
}

const write = (mem, id, kind) => {
  if (kind === 'message') mem.recordMessage(id, 'g', 'c', 'user', 'hello');
  if (kind === 'episode') mem.addEpisode(id, 'talked');
  if (kind === 'profile') mem.setProfile(id, { tone: 'cheeky' });
  if (kind === 'groupnote') mem.setGroupNotePart('g', id, 'running joke');
};

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// This engine takes one post function; run the clauses in order and report the first that fails.
const all = (...clauses) => (b, a, p) => {
  for (const c of clauses) {
    const r = c(b, a, p);
    if (r !== true) return r;
  }
  return true;
};

export const model = {
  name: 'memory privacy, users a and b, actors a, b, mod, owner',
  assumptions: [
    'two users, four row kinds (stored messages, episodes, profile, group-note part); facts go through the async addFacts and are checked by test/privacy.test.ts instead',
    'one row per kind is enough: the gate does not depend on counts',
    'admin = owner or Manage Server here; the admin-role path is covered by test/settings.test.ts',
    'user a is a member of the admin\'s server, user b is not; membership comes from Discord (guild.members.fetch)',
    'no concurrency; the async memory update racing /vergiss is covered by test/privacy.test.ts',
  ],
  init: () => ({ a: empty(), b: empty() }),
  terminal: () => true,
  actions: [
    {
      name: 'optin',
      params: () => USERS,
      pre: () => true,
      apply: (s, id) => run(s, (m) => m.optIn(id)),
      post: all(
        (b, a, id) => same(a[id], { ...b[id], opted: true }) || 'optin must turn memory on and leave stored rows alone',
        (b, a, id) => same(a[USERS.find((x) => x !== id)], b[USERS.find((x) => x !== id)]) || 'optin must not touch the other user',
      ),
    },
    {
      name: 'write',
      params: () => USERS.flatMap((id) => KINDS.map((kind) => ({ id, kind }))),
      pre: (s, p) => s[p.id].opted,
      apply: (s, p) => run(s, (m) => write(m, p.id, p.kind)),
      post: all(
        (b, a, p) => same(a[p.id], { ...b[p.id], [p.kind]: true }) || 'an allowed write must store exactly that row kind',
        (b, a, p) => same(a[USERS.find((x) => x !== p.id)], b[USERS.find((x) => x !== p.id)]) || 'a write must not touch the other user',
      ),
    },
    {
      name: 'forget',
      params: () => Object.keys(MEMBERS).flatMap((actor) => USERS.map((target) => ({ actor, target }))),
      pre: (s, p) => p.actor === p.target || p.actor === 'owner' || (p.actor === 'mod' && MEMBERS_OF_GUILD.has(p.target)),
      apply: (s, p) =>
        run(s, (m) => {
          if (!canManageUser(MEMBERS[p.actor], p.target, DEFAULTS, OWNER, MEMBERS_OF_GUILD.has(p.target))) throw new Error('not allowed');
          m.forget(p.target);
        }),
      post: all(
        (b, a, p) => same(a[p.target], empty()) || '/vergiss must remove every row and turn memory off',
        (b, a, p) => same(a[USERS.find((x) => x !== p.target)], b[USERS.find((x) => x !== p.target)]) || '/vergiss must not touch the other user',
      ),
    },
  ],
  invariants: [
    { name: 'no-data-without-optin', holds: (s) => USERS.every((id) => s[id].opted || !hasData(s[id])) || 'a user who is not opted in has stored data' },
  ],
  liveness: [
    { name: 'stored-data-can-always-be-deleted', from: (s) => hasData(s.a), to: (s) => !hasData(s.a) },
  ],
};
