// Property model: timers fire exactly once, after their time, survive restarts, and cancel only your own.
// Runs the project's real Timers on a fresh in-memory SQLite per step.
//   node --import tsx verify/timers.check.mjs
import { openDb } from '../src/db/index.ts';
import { Timers } from '../src/tools/timers.ts';

// State: clock (0..3, in units of 1000 ms) and each timer { owner, at, state, fired } where fired counts notifications.
const T = 1000;
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

function run(state, fn) {
  const db = openDb(':memory:');
  for (const t of state.timers)
    db.prepare("INSERT INTO timers(kind, user_id, guild_id, channel_id, name, started_at, fires_at, state) VALUES('timer', ?, 'g', 'c', ?, 0, ?, ?)")
      .run(t.owner, t.name, t.at * T, t.state);
  const timers = new Timers(db, () => {});
  const fired = fn(timers) ?? [];
  const rows = db.prepare('SELECT name, user_id, fires_at, state FROM timers ORDER BY id').all();
  const prev = new Map(state.timers.map((t) => [t.name, t]));
  const next = {
    clock: state.clock,
    timers: rows.map((r) => ({
      owner: r.user_id,
      name: r.name,
      at: r.fires_at / T,
      state: r.state,
      fired: (prev.get(r.name)?.fired ?? 0) + fired.filter((f) => f.name === r.name).length,
    })),
  };
  db.close();
  return next;
}

export const model = {
  name: 'timers: create, advance clock (claimDue), cancel, restart',
  assumptions: [
    'at most two timers (names t1, t2), clock from 0 to 3 seconds in whole seconds',
    'a restart is modelled by rebuilding Timers on the same rows (what run() does for every step)',
    'notification delivery itself (Discord send) is outside the model; claimDue decides what fires',
  ],
  init: () => ({ clock: 0, timers: [] }),
  terminal: (s) => s.clock === 3,
  actions: [
    {
      name: 'create',
      // at <= clock must be refused by the code (past or now); the model's horizon stops at 3
      params: (s) => (s.timers.length < 2 ? [{ owner: 'u', at: s.clock }, { owner: 'u', at: s.clock + 1 }, { owner: 'v', at: s.clock + 2 }].filter((p) => p.at <= 3) : []),
      pre: (s, p) => p.at > s.clock,
      apply: (s, p) =>
        run(s, (tm) => {
          tm.create('timer', p.owner, 'g', 'c', `t${s.timers.length + 1}`, p.at * T, s.clock * T);
        }),
      post: (b, a, p) =>
        same(a, { clock: b.clock, timers: [...b.timers, { owner: p.owner, name: `t${b.timers.length + 1}`, at: p.at, state: 'pending', fired: 0 }] }) ||
        'create must append exactly one pending timer for that owner and time',
    },
    {
      name: 'advance',
      pre: (s) => s.clock < 3,
      apply: (s) => {
        if (s.clock >= 3) throw new Error('end of the model horizon');
        const next = run(s, (tm) => tm.claimDue((s.clock + 1) * T));
        return { ...next, clock: s.clock + 1 };
      },
      post: (b, a) => {
        const clock = b.clock + 1;
        const expect = b.timers.map((t) => (t.state === 'pending' && t.at <= clock ? { ...t, state: 'done', fired: t.fired + 1 } : t));
        return same(a, { clock, timers: expect }) || 'advance must fire exactly the pending timers that are due, once each';
      },
    },
    {
      name: 'cancel',
      params: (s) => s.timers.flatMap((t) => [{ by: t.owner, name: t.name }, { by: 'intruder', name: t.name }]),
      pre: () => true, // cancel never throws; it returns 0 for someone else's timer
      apply: (s, p) => run(s, (tm) => void tm.cancel(p.by, p.name)),
      post: (b, a, p) => {
        const expect = b.timers.map((t) => (t.name === p.name && t.owner === p.by && t.state === 'pending' ? { ...t, state: 'cancelled' } : t));
        return same(a, { clock: b.clock, timers: expect }) || 'cancel must cancel only the owner\'s pending timer of that name';
      },
    },
  ],
  invariants: [
    { name: 'fires-at-most-once', holds: (s) => s.timers.every((t) => t.fired <= 1) || 'a timer fired twice' },
    { name: 'never-early', holds: (s) => s.timers.every((t) => t.fired === 0 || t.at <= s.clock) || 'a timer fired before its time' },
    { name: 'done-means-fired', holds: (s) => s.timers.every((t) => (t.state === 'done') === (t.fired === 1)) || 'done and fired disagree' },
  ],
  liveness: [
    {
      name: 'a-pending-timer-fires-or-is-cancelled',
      from: (s) => s.timers.some((t) => t.state === 'pending'),
      to: (s) => s.timers.every((t) => t.state !== 'pending'),
    },
  ],
};
