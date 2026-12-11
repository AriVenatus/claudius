import { getMeta, setMeta, type DB } from './db/index.js';
import { dot, fromBlob, toBlob, type Embedder } from './embeddings.js';

export interface Profile {
  tone?: string; // e.g. "cheeky, swears a lot, teases"
  insults?: 'never' | 'sometimes' | 'often';
  language?: string;
}

export class NotOptedInError extends Error {}

/** Memory said in DMs is stored with this place. */
export const DM = 'dm';
const placeOf = (where: string | null) => where ?? DM;
/**
 * Visibility of facts and episodes: in a DM (place 'dm') everything the user ever said is visible;
 * in a server only what was said in that server, so DM secrets never surface in a public channel.
 * Takes the place twice as parameters.
 */
/** Memories are shown to the model with the day they were learned, so "yesterday" can be read correctly. */
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const PLACE_FILTER = `AND (? = 'dm' OR place = ?)`;
/** Cosine similarity from which two facts count as the same (normalized vectors). */
export const DUPLICATE = 0.95;

export class Memory {
  constructor(
    private db: DB,
    public embedder: Embedder,
  ) {}

  private ensureUser(id: string) {
    this.db.prepare('INSERT OR IGNORE INTO users(id, created_at) VALUES(?, ?)').run(id, Date.now());
  }

  isOptedIn(id: string): boolean {
    return !!(this.db.prepare('SELECT opted_in FROM users WHERE id = ?').get(id) as { opted_in: number } | undefined)?.opted_in;
  }

  optIn(id: string) {
    this.ensureUser(id);
    this.db.prepare('UPDATE users SET opted_in = 1 WHERE id = ?').run(id);
  }

  /** Bans are per server; the owner's bans use guild '*' and apply everywhere, DMs included. */
  isBanned(id: string, guildId: string | null): boolean {
    return !!this.db.prepare("SELECT 1 FROM guild_bans WHERE user_id = ? AND guild_id IN ('*', ?)").get(id, guildId ?? '*');
  }

  setBanned(id: string, guildId: string, banned: boolean) {
    if (banned) this.db.prepare('INSERT OR IGNORE INTO guild_bans(guild_id, user_id) VALUES(?, ?)').run(guildId, id);
    else this.db.prepare('DELETE FROM guild_bans WHERE guild_id = ? AND user_id = ?').run(guildId, id);
  }

  private requireOptIn(id: string) {
    if (!this.isOptedIn(id)) throw new NotOptedInError(id);
  }

  recordMessage(userId: string, guildId: string | null, channelId: string, role: 'user' | 'assistant', content: string) {
    this.requireOptIn(userId);
    this.db
      .prepare('INSERT INTO messages(user_id, guild_id, channel_id, role, content, created_at) VALUES(?,?,?,?,?,?)')
      .run(userId, guildId, channelId, role, content, Date.now());
  }

  unprocessed(userId: string): { id: number; guild_id: string | null; role: string; content: string }[] {
    return this.db
      .prepare('SELECT id, guild_id, role, content FROM messages WHERE user_id = ? AND processed = 0 ORDER BY id')
      .all(userId) as any[];
  }

  markProcessed(userId: string, upToId: number) {
    this.db.prepare('UPDATE messages SET processed = 1 WHERE user_id = ? AND id <= ?').run(userId, upToId);
  }

  /** Processed messages are only needed until they are turned into memory; drop them after `days`. */
  pruneMessages(days = 30, now = Date.now()): number {
    return this.db.prepare('DELETE FROM messages WHERE processed = 1 AND created_at < ?').run(now - days * 86400_000).changes;
  }

  async addFacts(userId: string, texts: string[], place: string = DM) {
    this.requireOptIn(userId);
    if (!texts.length) return;
    const vecs = await this.embedder.embed(texts, 'passage');
    // opt-in is checked again inside the write: /vergiss may have run while embedding
    this.db.transaction(() => {
      this.requireOptIn(userId);
      this.insertFacts(userId, texts, vecs, place);
    })();
  }

  private insertFacts(userId: string, texts: string[], vecs: Float32Array[], place: string) {
    const ins = this.db.prepare('INSERT INTO facts(user_id, place, text, embedding, created_at) VALUES(?,?,?,?,?)');
    texts.forEach((t, i) => ins.run(userId, place, t, toBlob(vecs[i]), Date.now()));
  }

  /**
   * Store the result of one memory update in a single synchronous transaction that first re-checks opt-in,
   * so nothing can land after /vergiss. Returns false when the user is no longer opted in.
   */
  applyUpdate(
    userId: string,
    u: {
      place: string;
      facts: string[];
      vecs: Float32Array[];
      /** Corrections of known facts of this user and place; other ids are ignored. */
      updates?: { id: number; text: string; vec: Float32Array }[];
      /** Known facts of this user and place that are wrong or outdated now. */
      removes?: number[];
      profile?: Profile;
      episode?: string;
      groupNote?: { guildId: string; note: string };
      upToId: number;
    },
  ): boolean {
    return this.db.transaction(() => {
      if (!this.isOptedIn(userId)) return false;
      // user_id and place in every WHERE: a model answer can never touch another user's or another place's facts
      const upd = this.db.prepare('UPDATE facts SET text = ?, embedding = ?, created_at = ? WHERE id = ? AND user_id = ? AND place = ?');
      for (const x of u.updates ?? []) upd.run(x.text, toBlob(x.vec), Date.now(), x.id, userId, u.place);
      const del = this.db.prepare('DELETE FROM facts WHERE id = ? AND user_id = ? AND place = ?');
      for (const id of u.removes ?? []) del.run(id, userId, u.place);
      // a fact that says the same as a stored one (or an earlier new one) is dropped
      const seen = (this.db.prepare('SELECT embedding FROM facts WHERE user_id = ? AND place = ?').all(userId, u.place) as { embedding: Buffer }[]).map((r) => fromBlob(r.embedding));
      const fresh: string[] = [];
      const freshVecs: Float32Array[] = [];
      u.facts.forEach((f, i) => {
        if (seen.some((v) => dot(v, u.vecs[i]) >= DUPLICATE)) return;
        seen.push(u.vecs[i]);
        fresh.push(f);
        freshVecs.push(u.vecs[i]);
      });
      this.insertFacts(userId, fresh, freshVecs, u.place);
      if (u.profile) this.setProfile(userId, { ...this.getProfile(userId), ...u.profile });
      if (u.episode) this.addEpisode(userId, u.episode, u.place);
      if (u.groupNote) this.setGroupNotePart(u.groupNote.guildId, userId, u.groupNote.note);
      this.markProcessed(userId, u.upToId);
      return true;
    })();
  }

  /**
   * Top-k facts of this one user by similarity. Only ever reads rows WHERE user_id = userId.
   * shortcut: brute-force cosine over one user's facts in JS; fine up to ~50k facts per user, switch to sqlite-vec beyond that.
   */
  async searchFacts(userId: string, query: string, k = 8, where: string | null = null, spread?: number): Promise<string[]> {
    const rows = this.db.prepare(`SELECT text, embedding, created_at FROM facts WHERE user_id = ? ${PLACE_FILTER}`).all(userId, placeOf(where), placeOf(where)) as {
      created_at: number;
      text: string;
      embedding: Buffer;
    }[];
    if (!rows.length) return [];
    const [q] = await this.embedder.embed([query], 'query');
    return rows
      .map((r) => ({ text: `(${day(r.created_at)}) ${r.text}`, score: dot(q, fromBlob(r.embedding)) }))
      .sort((a, b) => b.score - a.score)
      // spread: keep only facts nearly as close as the best one, so an unrelated fact does not ride along
      .filter((r, _i, all) => spread === undefined || r.score >= all[0].score - spread)
      .slice(0, k)
      .map((r) => r.text);
  }

  /**
   * The stored facts of this user at this one place that a memory update should see, so it can skip, correct or
   * remove them: all of them when there are few, else the n closest to the conversation.
   */
  async factsForUpdate(userId: string, place: string, conversation: string, n = 30): Promise<{ id: number; text: string }[]> {
    const rows = this.db.prepare('SELECT id, text, embedding FROM facts WHERE user_id = ? AND place = ? ORDER BY id').all(userId, place) as { id: number; text: string; embedding: Buffer }[];
    if (rows.length <= n) return rows.map(({ id, text }) => ({ id, text }));
    const [q] = await this.embedder.embed([conversation.slice(-2000)], 'query');
    return rows
      .map((r) => ({ id: r.id, text: r.text, score: dot(q, fromBlob(r.embedding)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
      .map(({ id, text }) => ({ id, text }));
  }

  getProfile(userId: string): Profile {
    const row = this.db.prepare('SELECT data FROM profiles WHERE user_id = ?').get(userId) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : {};
  }

  setProfile(userId: string, p: Profile) {
    this.requireOptIn(userId);
    this.db
      .prepare('INSERT INTO profiles(user_id, data, updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .run(userId, JSON.stringify(p), Date.now());
  }

  addEpisode(userId: string, summary: string, place: string = DM) {
    this.requireOptIn(userId);
    this.db.prepare('INSERT INTO episodes(user_id, place, summary, created_at) VALUES(?,?,?,?)').run(userId, place, summary, Date.now());
  }

  /** Recent conversation summaries visible where the user is talking now (`where` = server id, or null for DMs). */
  recentEpisodes(userId: string, n = 3, where: string | null = null): string[] {
    return (
      this.db.prepare(`SELECT summary, created_at FROM episodes WHERE user_id = ? ${PLACE_FILTER} ORDER BY id DESC LIMIT ?`).all(userId, placeOf(where), placeOf(where), n) as { summary: string; created_at: number }[]
    ).map((r) => `(${day(r.created_at)}) ${r.summary}`);
  }

  /** Everything stored about a user, for /profil. `onlyPlace` limits it to one server (what a server admin may see). */
  export(userId: string, onlyPlace?: string) {
    const f = onlyPlace ? 'AND place = ?' : '';
    const args = onlyPlace ? [userId, onlyPlace] : [userId];
    return {
      optedIn: this.isOptedIn(userId),
      profile: this.getProfile(userId),
      facts: this.db.prepare(`SELECT id, place, text FROM facts WHERE user_id = ? ${f} ORDER BY id`).all(...args) as { id: number; place: string; text: string }[],
      episodes: this.db.prepare(`SELECT summary FROM episodes WHERE user_id = ? ${f} ORDER BY id DESC`).all(...args).map((r: any) => r.summary as string),
      groupNotes: this.db.prepare(`SELECT guild_id, note FROM group_notes WHERE user_id = ? ${onlyPlace ? 'AND guild_id = ?' : ''}`).all(...args) as { guild_id: string; note: string }[],
      storedMessages: (this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE user_id = ?').get(userId) as { n: number }).n,
    };
  }

  deleteFact(userId: string, factId: number): boolean {
    return this.db.prepare('DELETE FROM facts WHERE id = ? AND user_id = ?').run(factId, userId).changes > 0;
  }

  /** /vergiss: removes every row about the user and turns memory off until the next /optin. Returns cancelled timers. */
  forget(userId: string): number {
    const timers = (this.db.prepare("SELECT COUNT(*) AS n FROM timers WHERE user_id = ? AND state = 'pending'").get(userId) as { n: number }).n;
    this.db.transaction(() => {
      for (const t of ['facts', 'episodes', 'profiles', 'messages', 'group_notes']) this.db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(userId);
      this.db.prepare('DELETE FROM timers WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM quiz_scores WHERE user_id = ?').run(userId);
      this.db.prepare('UPDATE usage SET user_id = NULL WHERE user_id = ?').run(userId);
      this.db.prepare('UPDATE users SET opted_in = 0 WHERE id = ?').run(userId);
    })();
    return timers;
  }

  /** The server's group note: the parts of all opted-in contributors, newest first, capped at 1500 characters. */
  getGroupNote(guildId: string | null): string {
    if (!guildId) return '';
    const parts = this.db
      .prepare('SELECT n.note FROM group_notes n JOIN users u ON u.id = n.user_id WHERE n.guild_id = ? AND u.opted_in = 1 ORDER BY n.updated_at DESC')
      .all(guildId) as { note: string }[];
    return parts.map((p) => p.note).join('\n').slice(0, 1500);
  }

  clearGroupNote(guildId: string): number {
    return this.db.prepare('DELETE FROM group_notes WHERE guild_id = ?').run(guildId).changes;
  }

  /** The part of the group note that came from this user's messages (input for their next memory update). */
  getGroupNotePart(guildId: string, userId: string): string {
    return (this.db.prepare('SELECT note FROM group_notes WHERE guild_id = ? AND user_id = ?').get(guildId, userId) as { note: string } | undefined)?.note ?? '';
  }

  setGroupNotePart(guildId: string, userId: string, note: string) {
    this.requireOptIn(userId);
    this.db
      .prepare('INSERT INTO group_notes(guild_id, user_id, note, updated_at) VALUES(?,?,?,?) ON CONFLICT(guild_id, user_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at')
      .run(guildId, userId, note.slice(0, 500), Date.now());
  }

  /** Re-embed every fact when the embedding model changed. Returns how many were re-embedded. */
  async reindexIfNeeded(): Promise<number> {
    if (getMeta(this.db, 'embedder') === this.embedder.id) return 0;
    const rows = this.db.prepare('SELECT id, text FROM facts').all() as { id: number; text: string }[];
    const upd = this.db.prepare('UPDATE facts SET embedding = ? WHERE id = ?');
    for (let i = 0; i < rows.length; i += 32) {
      const batch = rows.slice(i, i + 32);
      const vecs = await this.embedder.embed(batch.map((r) => r.text), 'passage');
      this.db.transaction(() => batch.forEach((r, j) => upd.run(toBlob(vecs[j]), r.id)))();
    }
    setMeta(this.db, 'embedder', this.embedder.id);
    return rows.length;
  }
}
