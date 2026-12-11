import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'discord.js';
import type { App } from './app.js';
import { notifyTimer, startBot } from './bot.js';
import { Chat } from './chat.js';
import { getMeta, openDb, setMeta } from './db/index.js';
import { ApiEmbedder, LocalEmbedder } from './embeddings.js';
import { Router } from './llm/index.js';
import { Memory } from './memory.js';
import { Timers } from './tools/timers.js';
import { VoiceManager } from './voice/manager.js';
import { GroqSTT, HermesSTT } from './voice/stt.js';
import { AzureTTS, HermesTTS } from './voice/tts.js';

const env = process.env;
if (!env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const dataDir = env.DATA_DIR ?? './data';
mkdirSync(dataDir, { recursive: true });
env.MODEL_CACHE ??= join(dataDir, 'models');

const db = openDb(join(dataDir, 'claudius.db'));
const llm = new Router(db, {
  baseUrl: env.LLM_BASE_URL || 'https://routellm.abacus.ai/v1',
  apiKey: env.LLM_API_KEY || undefined,
  anthropicKey: env.ANTHROPIC_API_KEY || undefined,
  allFake: env.LLM_FAKE === '1',
});

const embedKey = env.EMBEDDING_API_KEY || env.LLM_API_KEY; // || not ??: .env.example leaves these as ''
const embedBase = env.EMBEDDING_BASE_URL || env.LLM_BASE_URL || 'https://routellm.abacus.ai/v1';
const apiEmbeddingsAvailable = !!(env.EMBEDDING_MODEL && embedKey);
const makeEmbedder = (choice: 'local' | 'api') =>
  choice === 'api' && apiEmbeddingsAvailable ? new ApiEmbedder(embedBase, embedKey!, env.EMBEDDING_MODEL!) : new LocalEmbedder();

let choice: 'local' | 'api' = getMeta(db, 'embedder_choice') === 'api' && apiEmbeddingsAvailable ? 'api' : 'local';
const memory = new Memory(db, makeEmbedder(choice));

let client: Client | undefined;
const timers = new Timers(db, (tm) => (client ? notifyTimer(client, app, tm) : undefined));
const keys = { tavily: env.TAVILY_API_KEY || undefined, youtube: env.YOUTUBE_API_KEY || undefined, giphy: env.GIPHY_API_KEY || undefined };

const chat = new Chat(db, llm, memory, timers, keys, (guildId) => {
  const members = client?.guilds.cache.get(guildId)?.members.cache;
  return members ? [...members.values()].flatMap((m) => [m.displayName, m.user.username, m.user.globalName ?? '']) : [];
});
// voice needs both directions: Hermes Agent for both when set, else Groq to listen and Azure to speak
const speech =
  env.HERMES_AUDIO_URL && env.HERMES_AUDIO_KEY
    ? { stt: new HermesSTT(env.HERMES_AUDIO_URL, env.HERMES_AUDIO_KEY), tts: new HermesTTS(env.HERMES_AUDIO_URL, env.HERMES_AUDIO_KEY) }
    : env.GROQ_API_KEY && env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION
      ? { stt: new GroqSTT(env.GROQ_API_KEY), tts: new AzureTTS(env.AZURE_SPEECH_KEY, env.AZURE_SPEECH_REGION) }
      : null;

const app: App = {
  db,
  llm,
  memory,
  timers,
  keys,
  ownerId: env.OWNER_ID || undefined,
  chat,
  voice: new VoiceManager({ db, llm, chat, memory, ownerId: env.OWNER_ID || undefined }, speech),
  apiEmbeddingsAvailable,
  embedderChoice: () => choice,
  async switchEmbedder(next) {
    choice = next;
    setMeta(db, 'embedder_choice', next);
    memory.embedder = makeEmbedder(next);
    return memory.reindexIfNeeded();
  },
};

const reindexed = await memory.reindexIfNeeded();
if (reindexed) console.log(`re-indexed ${reindexed} facts for ${memory.embedder.id}`);

client = await startBot(app, env.DISCORD_TOKEN, { devGuildId: env.DEV_GUILD_ID || undefined });

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    timers.stop();
    app.voice.leaveAll();
    await client?.destroy();
    db.close();
    process.exit(0);
  });
