import type { App } from '../src/app.js';
import { Chat } from '../src/chat.js';
import { openDb } from '../src/db/index.js';
import { HashEmbedder } from '../src/embeddings.js';
import { FakeLLM } from '../src/llm/fake.js';
import { Router } from '../src/llm/index.js';
import { Memory } from '../src/memory.js';
import { setSetting } from '../src/settings.js';
import { Timers, type TimerRow } from '../src/tools/timers.js';
import { VoiceManager } from '../src/voice/manager.js';

/** A full App on an in-memory DB with the fake LLM and the hashing embedder. All guilds use model "fake". */
export function makeApp(opts: { keys?: App['keys']; ownerId?: string } = {}) {
  const db = openDb(':memory:');
  const fake = new FakeLLM();
  const llm = new Router(db, {}, fake);
  const memory = new Memory(db, new HashEmbedder());
  const fired: TimerRow[] = [];
  const timers = new Timers(db, (t) => void fired.push(t));
  const keys = opts.keys ?? {};
  const chat = new Chat(db, llm, memory, timers, keys);
  const app: App = {
    db,
    llm,
    memory,
    timers,
    keys,
    ownerId: opts.ownerId ?? 'owner',
    chat,
    voice: new VoiceManager({ db, llm, chat, memory }, null),
    apiEmbeddingsAvailable: false,
    embedderChoice: () => 'local',
    switchEmbedder: async () => 0,
  };
  for (const g of ['g1', 'g2', null]) for (const k of ['chatModel', 'gateModel', 'profileModel']) setSetting(db, g, `ai.${k}`, 'fake');
  return { app, db, fake, memory, timers, fired };
}

export const TABLES_WITH_USER = ['facts', 'episodes', 'profiles', 'messages', 'timers', 'quiz_scores', 'usage'] as const;

export function rowsFor(db: App['db'], userId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const tb of TABLES_WITH_USER) out[tb] = (db.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE user_id = ?`).get(userId) as { n: number }).n;
  return out;
}

export const msg = (userId: string, text: string, guildId: string | null = 'g1', channelId = 'c1') => ({
  userId,
  userName: `name-${userId}`,
  guildId,
  channelId,
  text,
});
