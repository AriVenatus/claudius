import type { Chat } from './chat.js';
import type { DB } from './db/index.js';
import type { Router } from './llm/index.js';
import type { Memory } from './memory.js';
import type { Timers } from './tools/timers.js';
import type { VoiceManager } from './voice/manager.js';

/** Everything the Discord layer needs, built once in index.ts (and with fakes in tests). */
export interface App {
  db: DB;
  llm: Router;
  memory: Memory;
  chat: Chat;
  timers: Timers;
  ownerId?: string;
  keys: { tavily?: string; youtube?: string; giphy?: string };
  /** Owner-only, global: switch between the local and API embedder and re-index. Returns re-indexed count. */
  switchEmbedder(choice: 'local' | 'api'): Promise<number>;
  embedderChoice(): 'local' | 'api';
  apiEmbeddingsAvailable: boolean;
  /** Voice channel sessions (one per server). */
  voice: VoiceManager;
}
