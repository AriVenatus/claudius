import { describe, expect, it, vi } from 'vitest';
import { setSetting } from '../src/settings.js';
import type { VoiceControl } from '../src/tools/index.js';
import { monoToStereo, toWav16kMono } from '../src/voice/audio.js';
import { ALONE_MS, pickChannel, VoiceManager, type GuildPort, type VoiceChannelInfo } from '../src/voice/manager.js';
import { hasWakeWord, stripWakeWord, type VoiceIO } from '../src/voice/session.js';
import { normLang, type STT } from '../src/voice/stt.js';
import { speakable, type TTS } from '../src/voice/tts.js';
import { makeApp, rowsFor } from './helpers.js';

/** One second of 48 kHz stereo silence-free PCM: long enough to count as an utterance. */
const speech = (sec = 1) => Buffer.alloc(Math.round(sec * 48000 * 4), 1);

class FakeSTT implements STT {
  readonly model = 'fake-stt';
  calls: Buffer[] = [];
  constructor(private next: { text: string; language?: 'de' | 'en' }[] = []) {}
  say(text: string, language?: 'de' | 'en') {
    this.next.push({ text, language });
    return this;
  }
  async transcribe(wav: Buffer) {
    this.calls.push(wav);
    return this.next.shift() ?? { text: '' };
  }
}

class FakeTTS implements TTS {
  readonly model = 'fake-tts';
  calls: { text: string; voice: string }[] = [];
  async speak(text: string, voice: string) {
    this.calls.push({ text, voice });
    return Buffer.alloc(9600);
  }
}

class FakeIO implements VoiceIO {
  playing = false;
  played = 0;
  stops = 0;
  destroyed = false;
  hold = false;
  private release?: () => void;
  play() {
    this.played++;
    if (!this.hold) return Promise.resolve();
    this.playing = true;
    return new Promise<void>((r) => (this.release = r));
  }
  stop() {
    this.stops++;
    this.playing = false;
    this.release?.();
  }
  destroy() {
    this.destroyed = true;
  }
}

/** awayFromVoice: members in no voice channel; Ben is away unless a test puts him in voice with Claudius. */
function fakePort(o: { channels?: VoiceChannelInfo[]; askerIn?: string | null; humans?: number; awayFromVoice?: string[] } = {}) {
  const away = o.awayFromVoice ?? ['ben1'];
  const io = new FakeIO();
  const sent: (string | null)[] = [];
  const sentTo: string[] = [];
  const mentions: (string | undefined)[] = [];
  const state = { humans: o.humans ?? 1, connects: [] as string[] };
  const port: GuildPort = {
    id: 'g1',
    voiceChannels: () =>
      o.channels ?? [
        { id: 'v1', name: 'Lounge', askerCanJoin: true, botCanJoin: true },
        { id: 'v2', name: '🎮 Gaming', askerCanJoin: true, botCanJoin: true },
        { id: 'v3', name: 'Mods only', askerCanJoin: false, botCanJoin: true },
        { id: 'v4', name: 'Full', askerCanJoin: true, botCanJoin: false },
      ],
    voiceChannelOf: (id) => (away.includes(id) ? null : o.askerIn === undefined ? 'v1' : o.askerIn),
    humansIn: () => state.humans,
    members: () => [{ id: 'ben1', names: ['Ben', 'benni_99'] }, { id: 'bea', names: ['Bea'] }, { id: 'u', names: ['Ari'] }],
    textChannels: () => [{ id: 'c-allg', name: 'allgemein' }, { id: 'c-zock', name: '🎮 zocken' }, { id: 'text1', name: 'bot-chat' }],
    async connect(channelId) {
      state.connects.push(channelId);
      return io;
    },
    async send(c, text, _v, mention) {
      sent.push(text);
      sentTo.push(c);
      mentions.push(mention);
    },
  };
  return { port, io, sent, sentTo, mentions, state };
}

function voiceApp(opts: { mode?: 'wake' | 'always'; level?: 'low' | 'normal' | 'high' } = {}) {
  const base = makeApp();
  const stt = new FakeSTT();
  const tts = new FakeTTS();
  base.app.voice = new VoiceManager({ db: base.db, llm: base.app.llm, chat: base.app.chat, memory: base.memory }, { stt, tts });
  if (opts.mode) setSetting(base.db, 'g1', 'voice.mode', opts.mode);
  if (opts.level) setSetting(base.db, 'g1', 'voice.interjectLevel', opts.level);
  return { ...base, stt, tts };
}

async function joined(opts: Parameters<typeof voiceApp>[0] = {}) {
  const v = voiceApp(opts);
  const p = fakePort();
  const r = await v.app.voice.join(p.port, 'u', 'text1', null);
  expect(r).toEqual({ ok: true, channel: 'Lounge' });
  return { ...v, ...p, session: v.app.voice.session('g1')! };
}

const usage = (db: any, purpose: string) => (db.prepare('SELECT COUNT(*) AS n FROM usage WHERE purpose = ?').get(purpose) as { n: number }).n;

describe('audio helpers', () => {
  it('48 kHz stereo becomes a 16 kHz mono WAV of a third of the samples', () => {
    const wav = toWav16kMono(speech(1));
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.length).toBe(44 + 16000 * 2);
    expect(monoToStereo(Buffer.alloc(200)).length).toBe(400);
  });
  it('wake word and language names', () => {
    expect(hasWakeWord('Hey Claudius, wie spät ist es?')).toBe(true);
    expect(hasWakeWord('klaudius mach mal')).toBe(true);
    expect(hasWakeWord('frag mal die Claudia')).toBe(false);
    expect(stripWakeWord('Claudius, wie spät ist es?')).toBe('wie spät ist es?');
    expect(normLang('german')).toBe('de');
    expect(normLang('en')).toBe('en');
    expect(normLang('fr')).toBeUndefined();
    expect(speakable('Hier: [Artikel](https://x.de) und https://y.de **fett**')).toBe('Hier: Artikel und fett');
  });
});

describe('joining and leaving (asks 1, 2, 9)', () => {
  it('/join goes to the caller\'s channel, announces, /leave ends it', async () => {
    const v = voiceApp();
    const p = fakePort();
    expect(await v.app.voice.join(p.port, 'u', 'text1', null)).toEqual({ ok: true, channel: 'Lounge' });
    expect(p.sent[0]).toMatch(/Claudius, geh raus.*kein Audio gespeichert/s);
    expect(p.sentTo[0]).toBe('v1'); // the voice channel's own chat
    expect(v.app.voice.leave('g1')).toBe(true);
    expect(p.io.destroyed).toBe(true);
    expect(v.app.voice.leave('g1')).toBe(false);
  });

  it('announcement can be switched off', async () => {
    const v = voiceApp();
    setSetting(v.db, 'g1', 'voice.announce', false);
    const p = fakePort();
    await v.app.voice.join(p.port, 'u', 'text1', null);
    expect(p.sent).toEqual([]);
  });

  it('picks a channel by name and refuses what the asker cannot join', async () => {
    const v = voiceApp();
    const p = fakePort();
    expect(await v.app.voice.join(p.port, 'u', 't', 'Kanal gaming')).toEqual({ ok: true, channel: '🎮 Gaming' });
    expect(await v.app.voice.join(p.port, 'u', 't', 'mods only')).toEqual({ ok: false, reason: 'not_found' });
    expect(await v.app.voice.join(p.port, 'u', 't', 'full')).toEqual({ ok: false, reason: 'not_joinable' });
    expect(await v.app.voice.join(p.port, 'u', 't', 'nirgendwo')).toEqual({ ok: false, reason: 'not_found' });
    expect(await v.app.voice.join(fakePort({ askerIn: null }).port, 'u', 't', null)).toEqual({ ok: false, reason: 'not_in_voice' });
    expect(pickChannel([{ id: 'a', name: 'Lounge 2', askerCanJoin: true, botCanJoin: true }, { id: 'b', name: 'lounge', askerCanJoin: true, botCanJoin: true }], 'Lounge')?.id).toBe('b');
  });

  it('without speech keys or with voice switched off it does not join', async () => {
    const { app, db } = makeApp();
    expect(await app.voice.join(fakePort().port, 'u', 't', null)).toEqual({ ok: false, reason: 'no_keys' });
    const v = voiceApp();
    setSetting(v.db, 'g1', 'features.voice', false);
    expect(await v.app.voice.join(fakePort().port, 'u', 't', null)).toEqual({ ok: false, reason: 'feature_off' });
    void db;
  });

  it('leaves by itself after 2 minutes alone (liveness)', async () => {
    const v = await joined();
    v.state.humans = 0;
    v.app.voice.checkAlone(1000);
    v.app.voice.checkAlone(1000 + ALONE_MS - 1);
    expect(v.app.voice.session('g1')).toBeDefined();
    v.app.voice.checkAlone(1000 + ALONE_MS);
    expect(v.app.voice.session('g1')).toBeUndefined();
    expect(v.io.destroyed).toBe(true);
  });

  it('someone coming back resets the alone clock', async () => {
    const v = await joined();
    v.state.humans = 0;
    v.app.voice.checkAlone(0);
    v.state.humans = 1;
    v.app.voice.checkAlone(ALONE_MS - 10);
    v.state.humans = 0;
    v.app.voice.checkAlone(ALONE_MS);
    v.app.voice.checkAlone(ALONE_MS + 1000);
    expect(v.app.voice.session('g1')).toBeDefined();
  });

  it('chat: "komm in Kanal Gaming" joins through the join_voice tool, a hidden channel is refused', async () => {
    const v = voiceApp();
    const p = fakePort();
    const control: VoiceControl = {
      join: async (ch) => {
        const r = await v.app.voice.join(p.port, 'u', 'text1', ch);
        return r.ok ? `Joined ${r.channel}` : `refused: ${r.reason}`;
      },
      leave: async () => (v.app.voice.leave('g1') ? 'left' : 'not in voice'),
    };
    v.fake.push({ toolCalls: [{ id: 't1', name: 'join_voice', args: { channel: 'Gaming' } }] });
    v.fake.push((req) => String(req.messages.at(-1)?.content));
    const r = await v.app.chat.handle({ userId: 'u', userName: 'Ari', guildId: 'g1', channelId: 'text1', text: 'komm in Kanal Gaming' }, { voice: control });
    expect(r.text).toBe('Joined 🎮 Gaming');
    expect(p.state.connects).toEqual(['v2']);
    v.fake.push({ toolCalls: [{ id: 't2', name: 'join_voice', args: { channel: 'Mods only' } }] });
    v.fake.push((req) => String(req.messages.at(-1)?.content));
    const r2 = await v.app.chat.handle({ userId: 'u', userName: 'Ari', guildId: 'g1', channelId: 'text1', text: 'geh in mods only' }, { voice: control });
    expect(r2.text).toBe('refused: not_found');
    expect(p.state.connects).toEqual(['v2']);
  });
});

describe('listening and speaking (asks 3-7, 12)', () => {
  it('wake mode: answers "Claudius, ..." with the wake word stripped, in the voice of the detected language', async () => {
    const v = await joined();
    v.stt.say('Claudius, what time is it?', 'en');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.stt.calls).toHaveLength(1);
    expect(v.stt.calls[0].subarray(0, 4).toString()).toBe('RIFF');
    const last = v.fake.calls.at(-1)!;
    expect(String(last.messages.at(-1)?.content)).toBe('Ari: what time is it?');
    expect(String(last.messages[0].content)).toMatch(/voice channel: answer in 1-3 short spoken sentences/);
    expect(v.tts.calls).toEqual([{ text: '(fake) Ari: what time is it?', voice: 'en-US-AndrewNeural' }]);
    expect(v.io.played).toBe(1);
  });

  it('German speech uses the German voice set in /settings', async () => {
    const v = await joined();
    setSetting(v.db, 'g1', 'voice.voiceDe', 'de-DE-KillianNeural');
    v.stt.say('Claudius wie geht es dir', 'de');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.tts.calls[0].voice).toBe('de-DE-KillianNeural');
  });

  it('noise under 0.4 s costs nothing', async () => {
    const v = await joined();
    await v.session.utterance('u', 'Ari', speech(0.3));
    expect(v.stt.calls).toHaveLength(0);
  });

  it('always-on: the gate decides, the wake word skips the gate', async () => {
    const v = await joined({ mode: 'always' });
    v.stt.say('wer hat gestern gewonnen', 'de');
    v.fake.push('{"speak": false}');
    await v.session.utterance('a', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(0);
    v.stt.say('weiß das jemand', 'de');
    v.fake.push('{"speak": true}');
    await v.session.utterance('b', 'Ben', speech());
    expect(v.tts.calls).toHaveLength(1);
    const gateCalls = () => v.fake.calls.filter((c) => c.json).length;
    expect(gateCalls()).toBe(2);
    expect(String(v.fake.calls[0].messages[1].content)).toBe('Ari: wer hat gestern gewonnen');
    v.stt.say('Claudius, sag was', 'de');
    await v.session.utterance('a', 'Ari', speech());
    expect(gateCalls()).toBe(2);
    expect(v.tts.calls).toHaveLength(2);
  });

  it('interject level changes the gate instruction', async () => {
    const v = await joined({ mode: 'always', level: 'low' });
    v.stt.say('hallo zusammen');
    await v.session.utterance('a', 'Ari', speech());
    expect(String(v.fake.calls[0].messages[0].content)).toMatch(/only if someone asks Claudius/);
  });

  it('barge-in: only his name stops him; "Claudius, stopp" gets no reply; noise and other talk do not; switched off nothing does', async () => {
    const v = await joined();
    v.io.hold = true;
    v.stt.say('Claudius erzähl was');
    const done = v.session.utterance('u', 'Ari', speech());
    await vi.waitFor(() => expect(v.io.playing).toBe(true));
    v.stt.say('ich hol mir mal was zu trinken'); // someone else talking, no name
    await v.session.utterance('friend', 'Ben', speech());
    expect(v.io.stops).toBe(0);
    v.stt.say('Claudius, stopp');
    await v.session.utterance('friend', 'Ben', speech());
    expect(v.io.stops).toBe(1);
    await done;
    expect(v.fake.calls).toHaveLength(1); // "stopp" was not answered
    setSetting(v.db, 'g1', 'voice.bargeIn', false);
    v.io.playing = true;
    v.stt.say('Claudius, stopp');
    await v.session.utterance('friend', 'Ben', speech());
    expect(v.io.stops).toBe(1);
  });

  it('his bare name while he is quiet still gets an answer; a stop word alone does not', async () => {
    const v = await joined();
    v.stt.say('Claudius?');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(1);
    v.stt.say('Claudius, halt');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(1);
  });

  it('links and videos go to the text channel, not into the voice', async () => {
    const v = await joined();
    v.stt.say('Claudius gib mir den Link');
    v.fake.push('Hier: https://example.com/artikel');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.sent.at(-1)).toBe('Hier: https://example.com/artikel');
    expect(v.tts.calls[0].text).toBe('Hier:');
  });

  it('a timer set by voice pings the linked text channel', async () => {
    const v = await joined();
    v.stt.say('Claudius stell einen Timer auf 5 Minuten');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'set_timer', args: { duration: '5m', name: 'Pizza' } }] });
    v.fake.push('Timer läuft.');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.timers.list('u').map((t) => t.channel_id)).toEqual(['text1']);
  });
});

describe('privacy and cost in voice (asks 10, 11, 13-15)', () => {
  it('planted case: a non-opted speaker leaves no row; the opted-in speaker\'s same sentence is stored', async () => {
    const v = await joined();
    v.memory.optIn('in');
    for (const who of ['out', 'in']) {
      v.stt.say('Claudius, ich wohne in Hamburg und mein Hund heißt Bello');
      await v.session.utterance(who, who, speech());
    }
    expect(rowsFor(v.db, 'out')).toEqual(Object.fromEntries(Object.keys(rowsFor(v.db, 'out')).map((k) => [k, 0])));
    const stored = v.db.prepare("SELECT content FROM messages WHERE user_id = 'in' AND role = 'user'").all() as { content: string }[];
    expect(stored.map((r) => r.content)).toEqual(['ich wohne in Hamburg und mein Hund heißt Bello']);
    expect(v.db.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = 'out'").get()).toEqual({ n: 0 });
  });

  it('control: wake mode without the wake word costs only speech-to-text', async () => {
    const v = await joined();
    for (let n = 0; n < 5; n++) {
      v.stt.say(`wir reden über das Spiel ${n}`);
      await v.session.utterance('a', 'Ari', speech());
    }
    expect(v.fake.calls).toHaveLength(0);
    expect(v.tts.calls).toHaveLength(0);
    expect(usage(v.db, 'stt')).toBe(5);
    expect(usage(v.db, 'tts')).toBe(0);
  });

  it('speech is priced: Whisper bills at least 10 s, Azure per character', async () => {
    const v = await joined();
    v.stt.say('Claudius, hallo');
    await v.session.utterance('u', 'Ari', speech(2));
    const rows = v.db.prepare("SELECT purpose, input_tokens AS units, cost_usd FROM usage WHERE purpose IN ('stt','tts') ORDER BY id").all() as any[];
    expect(rows[0]).toMatchObject({ purpose: 'stt', units: 2 });
    expect(rows[0].cost_usd).toBeCloseTo((10 / 3600) * 0.04, 8);
    expect(rows[1].purpose).toBe('tts');
    expect(rows[1].cost_usd).toBeCloseTo((v.tts.calls[0].text.length * 15) / 1e6, 10);
  });

  it('the Whisper model from /settings is used and priced (Large v3: $0.111/h)', async () => {
    const v = await joined();
    const models: (string | undefined)[] = [];
    const orig = v.stt.transcribe.bind(v.stt);
    v.stt.transcribe = async (wav: Buffer, model?: string) => (models.push(model), orig(wav));
    setSetting(v.db, 'g1', 'sttModel', 'whisper-large-v3');
    v.stt.say('wir reden');
    await v.session.utterance('u', 'Ari', speech(2));
    expect(models).toEqual(['whisper-large-v3']);
    const row = v.db.prepare("SELECT model, cost_usd FROM usage WHERE purpose = 'stt'").get() as any;
    expect(row.model).toBe('whisper-large-v3');
    expect(row.cost_usd).toBeCloseTo((10 / 3600) * 0.111, 8);
  });

  it('with the budget spent: no STT, no LLM, no TTS, silence', async () => {
    const v = await joined();
    setSetting(v.db, 'g1', 'limits.dailyCostUsd', 0.01);
    const { guildToday } = await import('../src/llm/index.js');
    v.db.prepare("INSERT INTO usage(guild_id, model, purpose, input_tokens, output_tokens, cost_usd, day, created_at) VALUES('g1','x','chat',0,0,0.01,?,0)").run(guildToday(v.db, 'g1'));
    v.stt.say('Claudius, hallo');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.stt.calls).toHaveLength(0);
    expect(v.fake.calls).toHaveLength(0);
    expect(v.tts.calls).toHaveLength(0);
    expect(v.io.played).toBe(0);
  });

  it('the budget running out between transcript and reply stops before TTS', async () => {
    const v = await joined();
    setSetting(v.db, 'g1', 'limits.dailyCostUsd', 0.01);
    const { guildToday } = await import('../src/llm/index.js');
    v.stt.say('Claudius, hallo');
    v.fake.push(() => {
      v.db.prepare("INSERT INTO usage(guild_id, model, purpose, input_tokens, output_tokens, cost_usd, day, created_at) VALUES('g1','x','chat',0,0,0.02,?,0)").run(guildToday(v.db, 'g1'));
      return 'Antwort';
    });
    await v.session.utterance('u', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(0);
  });

  it('no file writes in the voice code', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = new URL('../src/voice/', import.meta.url);
    for (const f of readdirSync(dir)) expect(readFileSync(new URL(f, dir), 'utf8')).not.toMatch(/\b(writeFile|createWriteStream|appendFile|mkdtemp)\b/);
  });
});

describe('depth: voice control by voice, /voice status', () => {
  it('"Claudius, geh raus" said in the channel makes him leave', async () => {
    const v = await joined();
    v.stt.say('Claudius, geh raus');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'leave_voice', args: {} }] });
    v.fake.push('Tschüss.');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.app.voice.session('g1')).toBeUndefined();
    expect(v.io.destroyed).toBe(true);
    expect(v.tts.calls).toHaveLength(0); // closed: no reply into a channel he already left
  });

  it('"Claudius, komm in Kanal Gaming" moves him, with the speaker as the asker', async () => {
    const v = await joined();
    v.stt.say('Claudius, komm in Kanal Gaming');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'join_voice', args: { channel: 'Gaming' } }] });
    v.fake.push('Bin da.');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.state.connects).toEqual(['v1', 'v2']);
    expect(v.app.voice.session('g1')?.channelId).toBe('v2');
  });

  it('/voice shows channel, mode and today\'s voice cost', async () => {
    const { voiceStatus } = await import('../src/commands/handlers.js');
    const { getSettings } = await import('../src/settings.js');
    const v = await joined();
    v.stt.say('Claudius, hallo');
    await v.session.utterance('u', 'Ari', speech(2));
    const text = voiceStatus(v.app, 'g1', getSettings(v.db, 'g1'), 'de');
    expect(text).toMatch(/Ich bin in <#v1>, seit gerade eben, und habe 2 s Sprache gehört\. Raus mit \/leave\./);
    expect(text).toMatch(/Modus: Weckwort/);
    expect(text).toMatch(/Voice-Kosten heute .*: 0,0\d{3}\s\$/);
    expect(voiceStatus(makeApp().app, 'g1', getSettings(v.db, 'g1'), 'en')).toMatch(/not in a voice channel/);
  });

  it('cut test: without the control seam, voice still answers and nothing moves', async () => {
    const v = voiceApp();
    const p = fakePort();
    (v.app.voice as any).join = VoiceManager.prototype.join; // unchanged manager
    await v.app.voice.join(p.port, 'u', 'text1', null);
    const s = v.app.voice.session('g1')!;
    (s as any).env.control = undefined;
    v.stt.say('Claudius, geh raus');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'leave_voice', args: {} }] });
    v.fake.push((req) => String(req.messages.at(-1)?.content));
    await s.utterance('u', 'Ari', speech());
    expect(v.app.voice.session('g1')).toBeDefined();
    expect(v.tts.calls[0].text).toMatch(/only on servers/);
  });
});

describe('gaps found by planted defects', () => {
  it('WAV header carries the right RIFF size', () => {
    const wav = toWav16kMono(speech(1));
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  });

  it('a gate answer that is not JSON means silence, and the gate is booked as purpose gate', async () => {
    const v = await joined({ mode: 'always' });
    v.stt.say('irgendwas');
    v.fake.push('ja klar, sag was');
    await v.session.utterance('a', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(0);
    expect(usage(v.db, 'gate')).toBe(1);
    expect(v.fake.calls[0].messages[1].role).toBe('user');
  });

  it('the gate sees at most the last 10 transcript lines', async () => {
    const v = await joined({ mode: 'always' });
    for (let n = 0; n < 12; n++) {
      v.stt.say(`zeile ${n}`);
      v.fake.push('{"speak": false}');
      await v.session.utterance('a', 'Ari', speech());
    }
    expect(String(v.fake.calls.at(-1)!.messages[1].content).split('\n')).toHaveLength(10);
    expect(v.session.transcript).toHaveLength(10);
  });

  it('leaving while the answer is being prepared plays nothing', async () => {
    const v = await joined();
    v.stt.say('Claudius, erzähl was');
    v.fake.push(() => {
      v.app.voice.leave('g1');
      return 'Antwort';
    });
    await v.session.utterance('u', 'Ari', speech());
    expect(v.io.played).toBe(0);
    expect(v.tts.calls).toHaveLength(0);
  });

  it('leaving during text to speech plays nothing', async () => {
    const v = await joined();
    v.stt.say('Claudius, erzähl was');
    const orig = v.tts.speak.bind(v.tts);
    v.tts.speak = async (t, voice) => {
      v.app.voice.leave('g1');
      return orig(t, voice);
    };
    await v.session.utterance('u', 'Ari', speech());
    expect(v.io.played).toBe(0);
  });
});

describe('round 1 review fixes', () => {
  it('F3: a banned speaker and a muted Claudius cost nothing and get nothing', async () => {
    const v = await joined();
    v.memory.setBanned('troll', 'g1', true);
    v.stt.say('Claudius, hallo');
    await v.session.utterance('troll', 'Troll', speech());
    expect(v.stt.calls).toHaveLength(0);
    setSetting(v.db, 'g1', 'mutedUntil', Date.now() + 60_000);
    v.stt.say('Claudius, hallo');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.stt.calls).toHaveLength(0);
    expect(v.fake.calls).toHaveLength(0);
    expect(v.tts.calls).toHaveLength(0);
  });

  it('F4: switching voice off ends the session at once; /leave and leave_voice stay available', async () => {
    const { handleInteraction } = await import('../src/commands/handlers.js');
    const { fakeInteraction } = await import('./discord-fake.js');
    const { getSettings } = await import('../src/settings.js');
    const v = await joined();
    const off = fakeInteraction({ kind: 'select', userId: 'mod', manageGuild: true, customId: 'set:features', values: Object.keys(getSettings(v.db, 'g1').features).filter((f) => f !== 'voice') });
    await handleInteraction(off.i, v.app);
    expect(v.app.voice.session('g1')).toBeUndefined();
    expect(v.io.destroyed).toBe(true);
    const leave = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'leave' });
    await handleInteraction(leave.i, v.app);
    expect(JSON.stringify(leave.replies[0])).not.toMatch(/ausgeschaltet/);
    const { enabledTools } = await import('../src/tools/index.js');
    expect(enabledTools(getSettings(v.db, 'g1')).map((t) => t.name)).toContain('leave_voice');
    expect(enabledTools(getSettings(v.db, 'g1')).map((t) => t.name)).not.toContain('join_voice');
  });

  it('F4: a session whose voice feature was switched off elsewhere hears nothing', async () => {
    const v = await joined();
    setSetting(v.db, 'g1', 'features.voice', false);
    v.stt.say('Claudius, hallo');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.stt.calls).toHaveLength(0);
  });

  it('F7: two joins at once make one connection and one session', async () => {
    const v = voiceApp();
    const p = fakePort();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const connect = p.port.connect;
    p.port.connect = async (...a) => (await gate, connect(...a));
    const a = v.app.voice.join(p.port, 'u', 't', null);
    const b = v.app.voice.join(p.port, 'u', 't', null);
    release();
    expect(await a).toEqual({ ok: true, channel: 'Lounge' });
    expect(await b).toEqual({ ok: true, channel: 'Lounge' });
    expect(p.state.connects).toEqual(['v1']);
  });

  it('F8: a wrong Azure key: the answer goes to the text channel and the admin hint is posted once', async () => {
    const { ConfigError } = await import('../src/llm/index.js');
    const v = await joined();
    v.tts.speak = async () => {
      throw new ConfigError('Azure rejected AZURE_SPEECH_KEY or AZURE_SPEECH_REGION (401)');
    };
    for (const n of [1, 2]) {
      v.stt.say(`Claudius, frage ${n}`);
      await v.session.utterance('u', 'Ari', speech());
    }
    expect(v.sent.filter((x) => x?.startsWith('(fake)'))).toHaveLength(2);
    expect(v.sent.filter((x) => x?.includes('AZURE_SPEECH_KEY'))).toHaveLength(1);
    expect(v.io.played).toBe(0);
  });

  it('F8: a wrong Groq key is said in the text channel instead of a silent bot', async () => {
    const { ConfigError } = await import('../src/llm/index.js');
    const v = await joined();
    v.stt.transcribe = async () => {
      throw new ConfigError('Groq rejected GROQ_API_KEY (401)');
    };
    await v.session.utterance('u', 'Ari', speech());
    await v.session.utterance('u', 'Ari', speech());
    expect(v.sent.filter((x) => x?.includes('GROQ_API_KEY'))).toHaveLength(1);
  });

  it('F9: dragged into another channel, he follows it', async () => {
    const v = await joined();
    v.app.voice.moved('g1', 'v2');
    expect(v.app.voice.session('g1')?.channelId).toBe('v2');
  });

  it('F10: the slash option picks by id; one letter does not match a channel', async () => {
    const chans = [{ id: '111', name: 'General', askerCanJoin: true, botCanJoin: true }, { id: '222', name: 'General', askerCanJoin: true, botCanJoin: true }];
    expect(pickChannel(chans, '222')?.id).toBe('222');
    expect(pickChannel([{ id: 'x', name: 'Lounge', askerCanJoin: true, botCanJoin: true }], 'n')).toBeNull();
  });

  it('F12, F13: emoji are not read out, long replies end at a sentence, a greeting before the name goes', () => {
    expect(speakable('Klar 😄 mach ich 👍🏽')).toBe('Klar mach ich');
    const long = `${'Das ist ein Satz. '.repeat(40)}Und das hier wird abgeschnitten`;
    const out = speakable(long);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.endsWith('Satz.')).toBe(true);
    expect(stripWakeWord('Hey Claudius, wie spät ist es')).toBe('wie spät ist es');
  });
});

describe('round 2 review fixes', () => {
  it('F2: the answering model hears what was said just before; nothing of it is stored', async () => {
    const v = await joined();
    v.memory.optIn('ari');
    v.stt.say('Bayern hat drei zu eins verloren');
    await v.session.utterance('ben', 'Ben', speech());
    v.stt.say('Claudius, was meinst du dazu?');
    await v.session.utterance('ari', 'Ari', speech());
    const msgs = v.fake.calls.at(-1)!.messages.map((m) => String(m.content));
    expect(msgs.at(-2)).toBe('(Said just before in the voice channel, not to you:)\nBen: Bayern hat drei zu eins verloren');
    expect(msgs.at(-1)).toBe('Ari: was meinst du dazu?');
    const stored = (v.db.prepare('SELECT content FROM messages').all() as { content: string }[]).map((r) => r.content);
    expect(stored.join(' ')).not.toMatch(/Bayern/);
  });

  it('F4: the gate sees Claudius\'s own replies', async () => {
    const v = await joined({ mode: 'always' });
    v.stt.say('Claudius, sag hallo');
    v.fake.push('Hallo zusammen, schön euch zu hören.');
    await v.session.utterance('a', 'Ari', speech());
    v.stt.say('wie war das');
    v.fake.push('{"speak": false}');
    await v.session.utterance('a', 'Ari', speech());
    expect(String(v.fake.calls.at(-1)!.messages[1].content)).toMatch(/Claudius: Hallo zusammen, schön euch zu hören\./);
  });

  it('F3: a long reply starts with its first sentence; "Claudius, stopp" skips the rest', async () => {
    const v = await joined();
    v.io.hold = true;
    v.stt.say('Claudius, erzähl was');
    v.fake.push('Das ist der erste Satz der Antwort. Und hier kommt noch ein ganzer Rest, der lang ist.');
    const done = v.session.utterance('u', 'Ari', speech());
    await vi.waitFor(() => expect(v.io.playing).toBe(true));
    expect(v.tts.calls.map((c) => c.text)).toEqual(['Das ist der erste Satz der Antwort.', 'Und hier kommt noch ein ganzer Rest, der lang ist.']);
    v.stt.say('Claudius, stopp');
    await v.session.utterance('friend', 'Ben', speech());
    await done;
    expect(v.io.played).toBe(1);
  });

  it('F5: in always-on mode the announcement says he chimes in, and that speech goes to Groq', async () => {
    const v = voiceApp({ mode: 'always' });
    const p = fakePort();
    await v.app.voice.join(p.port, 'u', 't', null);
    expect(p.sent[0]).toMatch(/melde mich auch ungefragt.*Groq/s);
  });

  it('F6: the voice follows the language of the reply, not Whisper\'s guess', async () => {
    const { replyLanguage } = await import('../src/voice/session.js');
    expect(replyLanguage('Das ist nicht so schlimm, ich mach das schon.', 'en')).toBe('de');
    expect(replyLanguage('That is not a problem, I will do it.', 'de')).toBe('en');
    const v = await joined();
    v.stt.say('Claudius, play the Spotify thing', 'en');
    v.fake.push('Ich hab keinen Zugriff auf Spotify, das musst du schon selbst machen.');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.tts.calls[0].voice).toBe('de-DE-ConradNeural');
  });

  it('F7: lines Whisper makes up from noise are dropped', async () => {
    const { GroqSTT } = await import('../src/voice/stt.js');
    const answer = (j: object) => (async () => new Response(JSON.stringify(j), { status: 200 })) as unknown as typeof fetch;
    expect((await new GroqSTT('k', answer({ text: 'Untertitel im Auftrag des ZDF, 2021', segments: [{ no_speech_prob: 0.1 }] })).transcribe(Buffer.alloc(44))).text).toBe('');
    expect((await new GroqSTT('k', answer({ text: 'hm', segments: [{ no_speech_prob: 0.9 }] })).transcribe(Buffer.alloc(44))).text).toBe('');
    expect(await new GroqSTT('k', answer({ text: 'Claudius, hallo', language: 'german', segments: [{ no_speech_prob: 0.02 }] })).transcribe(Buffer.alloc(44))).toEqual({ text: 'Claudius, hallo', language: 'de' });
  });

  it('F9: HD voices are accepted, a French voice is not the German one', async () => {
    const { fitsSlot } = await import('../src/voice/tts.js');
    expect(fitsSlot('de-DE-Seraphina:DragonHDLatestNeural', 'de')).toBe(true);
    expect(fitsSlot('fr-FR-HenriNeural', 'de')).toBe(false);
    expect(fitsSlot('en-US-AndrewMultilingualNeural', 'de')).toBe(true);
    expect(fitsSlot("de-DE-x'><Neural", 'de')).toBe(false);
  });
});

describe('Azure voice names (live finding: de-DE-AdamMultilingualNeural does not exist)', () => {
  const azure = async (status: number, voices: string[] = []) => {
    const { AzureTTS } = await import('../src/voice/tts.js');
    const sent: { url: string; body: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      sent.push({ url, body: String(init?.body ?? '') });
      if (url.endsWith('/voices/list')) return new Response(JSON.stringify(voices.map((ShortName) => ({ ShortName }))), { status: 200 });
      return new Response(status === 200 ? new Uint8Array(4) : '', { status });
    }) as unknown as typeof fetch;
    return { tts: new AzureTTS('k', 'northeurope', f), sent };
  };

  it('a multilingual English voice reading German text is told the language', async () => {
    const { tts, sent } = await azure(200);
    await tts.speak('Na du', 'en-US-AdamMultilingualNeural', 'de');
    expect(sent[0].body).toContain("<voice name='en-US-AdamMultilingualNeural'><lang xml:lang='de-DE'>Na du</lang></voice>");
    await tts.speak('Na du', 'de-DE-ConradNeural', 'de');
    expect(sent[1].body).toContain("<voice name='de-DE-ConradNeural'>Na du</voice>");
  });

  it('a voice Azure rejects (400) is a setup problem that names the voice', async () => {
    const { ConfigError } = await import('../src/llm/index.js');
    const { tts } = await azure(400);
    await expect(tts.speak('x', 'de-DE-AdamMultilingualNeural', 'de')).rejects.toThrow(ConfigError);
    await expect(tts.speak('x', 'de-DE-AdamMultilingualNeural', 'de')).rejects.toThrow(/de-DE-AdamMultilingualNeural/);
  });

  it('/settings refuses a voice the region does not offer and suggests the real one', async () => {
    const { handleInteraction } = await import('../src/commands/handlers.js');
    const { fakeInteraction } = await import('./discord-fake.js');
    const { getSettings } = await import('../src/settings.js');
    const base = makeApp();
    const { tts } = await azure(200, ['de-DE-ConradNeural', 'en-US-AndrewNeural', 'en-US-AdamMultilingualNeural', 'de-DE-Klaus:MAI-Voice-2.1']);
    base.app.voice = new VoiceManager({ db: base.db, llm: base.app.llm, chat: base.app.chat, memory: base.memory }, { stt: new FakeSTT(), tts });
    const submit = async (de: string) => {
      const m = fakeInteraction({ kind: 'modal', userId: 'mod', manageGuild: true, customId: 'set:m:voices', fields: { de, en: 'en-US-AndrewNeural' } });
      await handleInteraction(m.i, base.app);
      return m.replies[0]?.embeds?.[0]?.data?.footer?.text ?? '';
    };
    expect(await submit('de-DE-AdamMultilingualNeural')).toMatch(/Azure kennt de-DE-AdamMultilingualNeural .* nicht\. Ähnliche: en-US-AdamMultilingualNeural/);
    expect(getSettings(base.db, 'g1').voice.voiceDe).toBe('de-DE-ConradNeural');
    expect(await submit('en-US-AdamMultilingualNeural')).toBe('');
    expect(getSettings(base.db, 'g1').voice.voiceDe).toBe('en-US-AdamMultilingualNeural');
    expect(await submit('de-DE-Klaus:MAI-Voice-2.1')).toBe('');
  });
});

describe('streamed speech', () => {
  it('mono to stereo works on a stream split at odd byte boundaries', async () => {
    const { monoToStereoStream, monoToStereo } = await import('../src/voice/audio.js');
    const { Readable } = await import('node:stream');
    const mono = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const out = Buffer.concat(await Readable.from([mono.subarray(0, 3), mono.subarray(3, 5), mono.subarray(5)]).pipe(monoToStereoStream()).toArray());
    expect(out).toEqual(monoToStereo(mono));
  });

  it('Azure audio comes back as a stream, so playback can start early', async () => {
    const { AzureTTS } = await import('../src/voice/tts.js');
    const f = (async () => new Response(new Uint8Array([1, 0, 2, 0]), { status: 200 })) as unknown as typeof fetch;
    const audio = await new AzureTTS('k', 'northeurope', f).speak('Hallo', 'de-DE-ConradNeural', 'de');
    expect(Buffer.isBuffer(audio)).toBe(false);
    expect(Buffer.concat(await (audio as import('node:stream').Readable).toArray())).toEqual(Buffer.from([1, 0, 2, 0]));
  });
});

describe('message_user: "Claudius, schreib Ben ..."', () => {
  it('by voice: pings only Ben in the voice channel chat, without naming who asked', async () => {
    const v = await joined();
    v.stt.say('Claudius, schreib Ben, dass er online kommen soll');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'message_user', args: { user: 'Ben', text: 'komm mal online, wir warten @everyone <@123>' } }] });
    v.fake.push('Hab ihm Bescheid gesagt.');
    await v.session.utterance('u', 'Ari', speech());
    expect(v.sent.at(-1)).toBe('<@ben1> komm mal online, wir warten everyone');
    expect(v.sentTo.at(-1)).toBe('text1'); // the text channel he was called from, not the voice chat
    expect(v.mentions.at(-1)).toBe('ben1');
    expect(v.sent.at(-1)).not.toMatch(/Ari/);
  });

  it('finds members by display or user name, asks back when several match, refuses unknown names', async () => {
    const { findMember } = await import('../src/tools/messenger.js');
    const members = [{ id: '1', names: ['Ben', 'benni_99'] }, { id: '2', names: ['Bea'] }, { id: '3', names: ['Bennet'] }];
    expect(findMember(members, '@Ben')).toEqual(members[0]);
    expect(findMember(members, 'benni')).toEqual(members[0]);
    expect(Array.isArray(findMember(members, 'benn'))).toBe(true); // benni_99 and Bennet
    expect(findMember(members, 'xy')).toBeNull();
  });

  it('at most 5 per person and hour; banned users and switched-off feature cannot use it', async () => {
    const { makeMessenger, MESSAGES_PER_HOUR } = await import('../src/tools/messenger.js');
    let now = 1_000_000;
    const posted: string[] = [];
    const m = (banned = false, requesterId = 'spammer') =>
      makeMessenger({ guildId: 'gx', requesterId, banned, members: () => [{ id: 'ben', names: ['Ben'] }], channels: () => [{ id: 'here', name: 'here' }], defaultChannelId: null, currentChannelId: 'here', post: async (_c, t) => void posted.push(t), now: () => now });
    for (let n = 0; n < MESSAGES_PER_HOUR; n++) expect(await m().send('Ben', `hi ${n}`)).toBe('Sent to Ben in <#here>.');
    expect(await m().send('Ben', 'one more')).toMatch(/Limit reached/);
    expect(await m(false, 'someone-else').send('Ben', 'hi')).toBe('Sent to Ben in <#here>.');
    now += 3_600_000;
    expect(await m().send('Ben', 'next hour')).toBe('Sent to Ben in <#here>.');
    expect(await m(true, 'banned').send('Ben', 'hi')).toBe('Not allowed for this user.');
    expect(posted).toHaveLength(MESSAGES_PER_HOUR + 2);
    const { enabledTools } = await import('../src/tools/index.js');
    const { getSettings, setSetting } = await import('../src/settings.js');
    const { db } = makeApp();
    expect(enabledTools(getSettings(db, 'g1')).map((t) => t.name)).toContain('message_user');
    setSetting(db, 'g1', 'features.messageUser', false);
    expect(enabledTools(getSettings(db, 'g1')).map((t) => t.name)).not.toContain('message_user');
  });
});

describe('message_user channels', () => {
  it('a named channel wins, else the default from /settings, else where the request came from', async () => {
    const v = await joined();
    const say = async (args: Record<string, unknown>) => {
      v.stt.say('Claudius, schreib Ben was');
      v.fake.push({ toolCalls: [{ id: 't', name: 'message_user', args }] });
      v.fake.push('ok');
      await v.session.utterance('u', 'Ari', speech());
      return v.sentTo.at(-1);
    };
    expect(await say({ user: 'Ben', text: 'hi' })).toBe('text1'); // where he was called from, never the voice chat
    setSetting(v.db, 'g1', 'permissions.messageChannelId', 'c-allg');
    expect(await say({ user: 'Ben', text: 'hi' })).toBe('c-allg');
    expect(await say({ user: 'Ben', text: 'hi', channel: '#zocken' })).toBe('c-zock');
    const before = v.sent.length;
    await say({ user: 'Ben', text: 'hi', channel: 'geheim' }); // not visible to the asker
    expect(v.sent.length).toBe(before + 0);
  });
});

describe('joining from chat without a chat reply', () => {
  it('"@Claudius komm zu mir" reacts with 🎙️ and sends no text', async () => {
    const v = voiceApp();
    const p = fakePort();
    const reactions: string[] = [];
    const control: VoiceControl = {
      join: async (ch) => {
        const r = await v.app.voice.join(p.port, 'u', 'text1', ch);
        return r.ok ? `Joined voice channel "${r.channel}".` : `refused: ${r.reason}`;
      },
      leave: async () => 'left',
    };
    v.fake.push({ toolCalls: [{ id: 't1', name: 'join_voice', args: {} }] });
    v.fake.push('Bin drin.'); // models still say it; the code drops the one-liner
    const r = await v.app.chat.handle({ userId: 'u', userName: 'Ari', guildId: 'g1', channelId: 'text1', text: 'komm zu mir' }, { voice: control, react: async (e) => void reactions.push(e) });
    expect(reactions).toEqual(['🎙️']);
    expect(r.text).toBe('');
    expect(p.state.connects).toEqual(['v1']);
  });
});

describe('a join with another question keeps the answer', () => {
  it('a longer reply after a join is sent', async () => {
    const v = voiceApp();
    const p = fakePort();
    const control: VoiceControl = { join: async () => ((await v.app.voice.join(p.port, 'u', 't', null)).ok ? 'Joined voice channel "Lounge".' : 'no'), leave: async () => 'left' };
    v.fake.push({ toolCalls: [{ id: 't1', name: 'join_voice', args: {} }] });
    v.fake.push('Bayern hat gestern 3:1 gegen Dortmund gewonnen, Kane mit zwei Toren.');
    const r = await v.app.chat.handle({ userId: 'u', userName: 'Ari', guildId: 'g1', channelId: 't', text: 'komm zu mir und sag wer gewonnen hat' }, { voice: control, react: async () => {} });
    expect(r.text).toBe('Bayern hat gestern 3:1 gegen Dortmund gewonnen, Kane mit zwei Toren.');
  });
});

describe('message_user never posts into a voice chat', () => {
  it('called from a voice chat with no default set: says so instead of posting', async () => {
    const { makeMessenger } = await import('../src/tools/messenger.js');
    const posted: string[] = [];
    const m = makeMessenger({ guildId: 'gy', requesterId: 'r', banned: false, members: () => [{ id: 'ben', names: ['Ben'] }], channels: () => [{ id: 'allg', name: 'allgemein' }], defaultChannelId: null, currentChannelId: 'voice-chat', post: async (c) => void posted.push(c) });
    expect(await m.send('Ben', 'hi')).toMatch(/No normal text channel/);
    expect(await m.send('Ben', 'hi', 'allgemein')).toBe('Sent to Ben in <#allg>.');
    expect(posted).toEqual(['allg']);
  });
});

describe('always-on: he joins in like one of the group', () => {
  it('the normal gate lets him chime in on small talk and leaves room for thinking models', async () => {
    const v = await joined({ mode: 'always' });
    v.stt.say('ich hab gestern drei Stunden Tetris gespielt', 'de');
    v.fake.push('{"speak": true}');
    await v.session.utterance('a', 'Ari', speech());
    const gate = v.fake.calls[0];
    expect(String(gate.messages[0].content)).toMatch(/one of the group/);
    expect(String(gate.messages[0].content)).toMatch(/also in small talk between others/);
    expect(String(gate.messages[0].content)).not.toMatch(/no for small talk/);
    expect(gate.maxTokens).toBeGreaterThanOrEqual(200);
    expect(v.tts.calls).toHaveLength(1);
  });

  it('a failing gate model is logged and keeps him quiet, without breaking the session', async () => {
    const v = await joined({ mode: 'always' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    v.stt.say('erzähl mal was');
    v.fake.push(() => {
      throw new Error('400 response_format not supported');
    });
    await expect(v.session.utterance('a', 'Ari', speech())).resolves.toBeUndefined();
    expect(err.mock.calls.some((c) => String(c[0]).includes('voice gate failed'))).toBe(true);
    expect(v.tts.calls).toHaveLength(0);
    err.mockRestore();
    v.stt.say('Claudius, bist du da?');
    await v.session.utterance('a', 'Ari', speech());
    expect(v.tts.calls).toHaveLength(1);
  });
});

describe('message_user when both are in his voice channel', () => {
  it('says it out loud instead of posting when asker and target are in his voice channel', async () => {
    const v = voiceApp();
    const p = fakePort({ awayFromVoice: [] }); // Ben is in the voice channel too
    await v.app.voice.join(p.port, 'u', 'text1', null);
    const session = v.app.voice.session('g1')!;
    v.stt.say('Claudius, sag Ben, dass er dran ist');
    v.fake.push({ toolCalls: [{ id: 't1', name: 'message_user', args: { user: 'Ben', text: 'du bist dran' } }] });
    v.fake.push((req) => {
      const result = req.messages.find((m) => m.role === 'tool');
      expect(String(result?.content)).toMatch(/Ben is in this voice channel with you, so nothing was posted/);
      return 'Ben, du bist dran.';
    });
    await session.utterance('u', 'Ari', speech());
    expect(p.mentions.filter(Boolean)).toEqual([]);
    expect(p.sent.filter((t) => t?.includes('du bist dran'))).toEqual([]);
    expect(v.tts.calls.map((c) => c.text).join(' ')).toMatch(/Ben, du bist dran/);
  });

  it('still pings in the chat when the target is not in his voice channel', async () => {
    const { makeMessenger } = await import('../src/tools/messenger.js');
    const posted: string[] = [];
    const m = makeMessenger({ guildId: 'gz', requesterId: 'r', banned: false, members: () => [{ id: 'ben', names: ['Ben'] }], channels: () => [{ id: 'allg', name: 'allgemein' }], defaultChannelId: 'allg', currentChannelId: 'allg', post: async (_c, t) => void posted.push(t), inMyVoice: (id) => id === 'r' });
    expect(await m.send('Ben', 'komm online')).toBe('Sent to Ben in <#allg>.');
    expect(posted).toEqual(['<@ben> komm online']);
  });

  it('a name it cannot find gets close suggestions instead of a dead end', async () => {
    const { makeMessenger, similarMembers } = await import('../src/tools/messenger.js');
    const members = [{ id: '1', names: ['Benedikt', 'bene_07'] }, { id: '2', names: ['Tewes'] }, { id: '3', names: ['Lara'] }];
    expect(similarMembers(members, 'Tevez').map((x) => x.id)).toEqual(['2']);
    expect(similarMembers(members, 'xyzq')).toEqual([]);
    const m = makeMessenger({ guildId: 'gq', requesterId: 'r', banned: false, members: () => members, channels: () => [{ id: 'allg', name: 'allgemein' }], defaultChannelId: 'allg', currentChannelId: 'allg', post: async () => {} });
    expect(await m.send('Tevez', 'hi')).toMatch(/No server member called "Tevez". Close names: Tewes/);
  });
});

describe('always-on without his name', () => {
  it('answers lines without "Claudius" whenever the gate says so, again and again, with the right speaker', async () => {
    const v = await joined({ mode: 'always', level: 'normal' });
    v.stt.say('ich hab heute drei Pizzen gegessen', 'de');
    v.fake.push('{"speak": true}');
    v.fake.push('Drei? Respekt.');
    await v.session.utterance('a', 'Ari', speech());
    v.stt.say('und ich hab im Ranked verloren', 'de');
    v.fake.push('{"speak": true}');
    v.fake.push((req) => {
      // the answering model gets the new speaker as the last line and Ari's line as context
      expect(String(req.messages.at(-1)!.content)).toBe('Bea: und ich hab im Ranked verloren');
      expect(String(req.messages[0].content)).toMatch(/You are talking to Bea/);
      return 'Wieder mal.';
    });
    await v.session.utterance('bea', 'Bea', speech());
    expect(v.fake.calls.filter((c) => c.json)).toHaveLength(2); // the gate ran for both lines, no name needed
    expect(v.tts.calls.map((c) => c.text)).toEqual(['Drei? Respekt.', 'Wieder mal.']);
  });
});

describe('only German and English are heard', () => {
  it('a line Whisper heard as another language is dropped, German and English stay', async () => {
    const { GroqSTT } = await import('../src/voice/stt.js');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const answer = (j: object) => (async () => new Response(JSON.stringify(j), { status: 200 })) as unknown as typeof fetch;
    const seg = [{ no_speech_prob: 0.05 }];
    expect((await new GroqSTT('k', answer({ text: 'Já, takk fyrir', language: 'icelandic', segments: seg })).transcribe(Buffer.alloc(44))).text).toBe('');
    expect((await new GroqSTT('k', answer({ text: 'Oui, c’est ça', language: 'french', segments: seg })).transcribe(Buffer.alloc(44))).text).toBe('');
    expect(await new GroqSTT('k', answer({ text: 'na klar', language: 'german', segments: seg })).transcribe(Buffer.alloc(44))).toEqual({ text: 'na klar', language: 'de' });
    expect(await new GroqSTT('k', answer({ text: 'sure thing', language: 'english', segments: seg })).transcribe(Buffer.alloc(44))).toEqual({ text: 'sure thing', language: 'en' });
    log.mockRestore();
  });
});
