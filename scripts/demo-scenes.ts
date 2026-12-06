import type { App } from '../src/app.js';
import { Chat } from '../src/chat.js';
import { handleInteraction, videoEmbeds, welcomeEmbed } from '../src/commands/handlers.js';
import { openDb } from '../src/db/index.js';
import { HashEmbedder } from '../src/embeddings.js';
import { t } from '../src/i18n.js';
import { FakeLLM } from '../src/llm/fake.js';
import { Router } from '../src/llm/index.js';
import { Memory } from '../src/memory.js';
import { setSetting } from '../src/settings.js';
import { VoiceManager, type GuildPort } from '../src/voice/manager.js';
import { Timers } from '../src/tools/timers.js';

export interface Scene {
  trigger: string;
  content?: string;
  embeds?: any[];
  components?: any[];
  ephemeral?: boolean;
  /** Part of the voice flow (demo.ts --voice renders only these). */
  voice?: boolean;
}

export function makeDemoApp(): App & { fake: FakeLLM } {
  const db = openDb(':memory:');
  const fake = new FakeLLM();
  const llm = new Router(db, {}, fake);
  const memory = new Memory(db, new HashEmbedder());
  const timers = new Timers(db, () => {});
  for (const k of ['chatModel', 'gateModel', 'profileModel']) setSetting(db, 'g1', `ai.${k}`, 'fake');
  const chat = new Chat(db, llm, memory, timers, {});
  return {
    db, llm, memory, timers, fake, keys: {}, ownerId: 'owner', chat,
    voice: new VoiceManager({ db, llm, chat, memory }, null),
    apiEmbeddingsAvailable: false, embedderChoice: () => 'local', switchEmbedder: async () => 0,
  };
}

const json = (x: any) => (x && typeof x.toJSON === 'function' ? x.toJSON() : x);

/** Run one slash command or component through the real handler and capture what it sends. */
async function run(app: App, o: { command?: string; sub?: string; options?: Record<string, unknown>; customId?: string; values?: string[]; select?: boolean; admin?: boolean; user?: string }): Promise<Scene> {
  let captured: any = {};
  const opt = (k: string) => o.options?.[k] ?? null;
  const i: any = {
    guildId: 'g1', channelId: 'c1', channel: { isThread: () => false },
    user: { id: o.user ?? 'ari', username: 'Ari', displayName: 'Ari' },
    member: { roles: { cache: new Map() } },
    memberPermissions: { has: () => !!o.admin },
    commandName: o.command, customId: o.customId ?? '', values: o.values ?? [],
    deferred: false, replied: false,
    options: { getSubcommand: () => o.sub, getUser: opt, getString: opt, getInteger: opt },
    isChatInputCommand: () => !!o.command,
    isMessageComponent: () => !o.command, isModalSubmit: () => false, isButton: () => !o.command && !o.select,
    isStringSelectMenu: () => !!o.select, isChannelSelectMenu: () => false, isRoleSelectMenu: () => false, isRepliable: () => true,
    reply: async (r: any) => void (captured = r), update: async (r: any) => void (captured = r),
    deferReply: async (r?: any) => { i.deferred = true; captured.flags = r?.flags; },
    editReply: async (r: any) => void (captured = { ...(typeof r === 'string' ? { content: r } : r), flags: captured.flags }),
  };
  await handleInteraction(i, app);
  const r = typeof captured === 'string' ? { content: captured } : captured;
  return { trigger: '', content: r.content, embeds: (r.embeds ?? []).map(json), components: (r.components ?? []).map(json), ephemeral: !!r.flags };
}

export async function demoScenes(app: App & { fake: FakeLLM }): Promise<Scene[]> {
  const scenes: Scene[] = [];
  const add = (trigger: string, s: Omit<Scene, 'trigger'>) => scenes.push({ ...s, trigger });

  add('(Claudius joins a server)', { embeds: [welcomeEmbed('de').toJSON()] });
  add('/hilfe', await run(app, { command: 'help' }));
  add('/optin', await run(app, { command: 'optin' }));

  // Give Ari a remembered past so /profil and chat show memory at work.
  await app.memory.addFacts('ari', ['Ari spielt Valorant und hat gestern drei Runden in Folge verloren', 'Ari hat einen Hund namens Bello'], 'g1');
  app.memory.setProfile('ari', { tone: 'frech, flucht gern, Gaming-Slang', insults: 'often', language: 'de' });
  app.memory.addEpisode('ari', 'Hat über das verlorene Valorant-Match gejammert und Revanche angekündigt.', 'g1');

  app.fake.push('Na, du Lappen 😏 Nach drei Niederlagen gestern in Valorant würd ich an deiner Stelle erstmal Aim-Training machen, statt hier rumzupöbeln. Revanche heute oder kneifst du wieder?');
  const r = await app.chat.handle({ userId: 'ari', userName: 'Ari', guildId: 'g1', channelId: 'c1', text: 'na du Lappen, was geht' });
  add('@Claudius na du Lappen, was geht   (chat line, AI answer scripted for the demo)', { content: r.text });

  add('/timer start dauer:5m name:Pizza', await run(app, { command: 'timer', sub: 'start', options: { duration: '5m', name: 'Pizza' } }));
  add('(5 minutes later)', { content: t('de', 'timer.fire', { user: '<@ari>', name: 'Pizza' }) });
  add('/erinnerung wann:18:00 text:Müll raus', await run(app, { command: 'remind', options: { when: '18:00', text: 'Müll raus' } }));
  add('/stoppuhr aktion:start', await run(app, { command: 'stopwatch', options: { action: 'start' } }));

  add('/youtube suche:lofi hip hop', {
    embeds: videoEmbeds([{ title: 'lofi hip hop radio 📚 beats to relax/study to', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk', channel: 'Lofi Girl', thumbnail: 'https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg' }]).map(json),
  });

  app.fake.push('{"question":"Welches Tier ist das schnellste an Land?","options":["Löwe","Gepard","Antilope","Windhund"],"answer":1}');
  add('/quiz thema:Tiere   (question from the AI, scripted for the demo)', await run(app, { command: 'quiz', options: { topic: 'Tiere' } }));
  add('/wuerfel seiten:20 anzahl:2', await run(app, { command: 'dice', options: { sides: 20, count: 2 } }));
  add('/profil', await run(app, { command: 'profile' }));
  add('/einstellungen   (admin)', await run(app, { command: 'settings', admin: true }));
  add('/einstellungen → Funktionen', await run(app, { customId: 'set:cat', values: ['features'], select: true, admin: true }));
  add('/einstellungen → Persönlichkeit', await run(app, { customId: 'set:cat', values: ['persona'], select: true, admin: true }));
  add('/stats   (admin)', await run(app, { command: 'stats', admin: true }));
  add('/einstellungen   (not an admin)', await run(app, { command: 'settings', user: 'pleb' }));

  // Voice: real manager, session and texts; speech-to-text and text-to-speech are stand-ins, nothing is played.
  const heard: string[] = [];
  const said: string[] = [];
  const voice = new VoiceManager({ db: app.db, llm: app.llm, chat: app.chat, memory: app.memory }, {
    stt: { model: 'demo', transcribe: async () => ({ text: heard.shift() ?? '', language: 'de' as const }) },
    tts: { model: 'demo', speak: async (text: string) => (said.push(text), Buffer.alloc(0)) },
  });
  const posted: string[] = [];
  const port: GuildPort = {
    id: 'g1',
    voiceChannels: () => [{ id: 'v1', name: 'Zocken', askerCanJoin: true, botCanJoin: true }],
    voiceChannelOf: () => 'v1',
    humansIn: () => 2,
    members: () => [{ id: 'ben', names: ['Ben'] }],
    textChannels: () => [{ id: 'c1', name: 'allgemein' }],
    connect: async () => ({ playing: false, play: async () => {}, stop() {}, destroy() {} }),
    send: async (_c, text) => void (text && posted.push(text)),
  };
  const firstVoice = scenes.length;
  const joined = await voice.join(port, 'ari', 'c1', null);
  add('@Claudius komm zu mir   (chat line; the AI calls join_voice)', { content: joined.ok ? t('de', 'voice.joined', { channel: joined.channel }) : '' });
  add('(Claudius joins the voice channel)', { content: posted[0] });
  heard.push('Claudius, wer hat gestern in Valorant gewonnen?');
  app.fake.push('Du jedenfalls nicht, Ari. Drei Runden verloren, schon vergessen?');
  await voice.session('g1')!.utterance('ari', 'Ari', Buffer.alloc(48000 * 4));
  add('🎙️ Ari says: „Claudius, wer hat gestern in Valorant gewonnen?“   (voice; AI answer scripted)', { content: `🔊 Claudius sagt: „${said[0]}“` });
  app.voice = voice;
  add('/voice', await run(app, { command: 'voice' }));
  add('/einstellungen → Voice', await run(app, { customId: 'set:cat', values: ['voice'], select: true, admin: true }));
  add('/join   (voice keys not in .env yet, a member)', { content: t('de', 'voice.err.no_keys'), ephemeral: true });
  add('/join   (voice keys not in .env yet, an admin)', { content: t('de', 'voice.err.no_keys.admin'), ephemeral: true });
  for (const sc of scenes.slice(firstVoice)) sc.voice = true;
  setSetting(app.db, 'g1', 'limits.dailyCostUsd', 0);
  const noKey = makeDemoApp();
  setSetting(noKey.db, 'g1', 'ai.chatModel', 'claude-haiku-4-5');
  add('/roastme   (no AI key in .env yet)', await run(noKey, { command: 'roastme' }));
  add('/roastme   (daily budget used up)', await run(app, { command: 'roastme' }));
  return scenes;
}
