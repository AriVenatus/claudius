import { readFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import type { Chat } from '../chat.js';
import type { DB } from '../db/index.js';
import { ConfigError, CostLimitError, type Router } from '../llm/index.js';
import { t } from '../i18n.js';
import type { Memory } from '../memory.js';
import { chatAllowed } from '../permissions.js';
import { getSettings, type GuildSettings } from '../settings.js';
import type { VoiceControl } from '../tools/index.js';
import type { Messenger } from '../tools/messenger.js';
import type { VoiceMod } from '../tools/moderation.js';
import type { VideoResult } from '../tools/web.js';
import { seconds, toWav16kMono } from './audio.js';
import type { STT } from './stt.js';
import { speakable, type TTS } from './tts.js';

const VOICE_PRICES = JSON.parse(readFileSync(new URL('../../config/prices.json', import.meta.url), 'utf8'))._voice as {
  sttPerHour: Record<string, number>;
  sttMinSeconds: number;
  ttsPerMillionChars: number;
};
export const sttCost = (sec: number, model = 'whisper-large-v3-turbo') =>
  (Math.max(sec, VOICE_PRICES.sttMinSeconds) / 3600) * (VOICE_PRICES.sttPerHour[model] ?? VOICE_PRICES.sttPerHour['whisper-large-v3-turbo']);
export const ttsCost = (chars: number) => (chars * VOICE_PRICES.ttsPerMillionChars) / 1e6;

/** Shorter sounds (a cough, a click) are dropped before they cost a Whisper call billed at 10 s. */
export const MIN_UTTERANCE_S = 0.4;
const TRANSCRIPT_LINES = 10;

/** Whisper writes the name in several ways; "Claudia" must not count. */
const WAKE = /\b(c|k)laudi(us|o)\b[\s,.!?:;-]*/i;
export const hasWakeWord = (text: string) => WAKE.test(text);
const GREETING = /^\s*(hey|hi|hallo|ok|okay|yo|na)[\s,.!]*/i;
export const stripWakeWord = (text: string) => text.replace(WAKE, '').replace(GREETING, '').trim();

/** "Claudius, stopp": after the name, only a stop word. He goes quiet and does not answer. */
const STOP = /^(stop+|halt|ruhe|still|sei (mal )?still|schnauze|klappe|genug|shut up|be quiet|quiet|enough)[\s.!]*$/i;
export const isStop = (afterName: string) => !afterName || STOP.test(afterName);

/** The audio side of a session: the Discord adapter in production, a fake in tests. */
export interface VoiceIO {
  /** Plays 48 kHz mono PCM; resolves when it finished or was stopped. */
  play(pcmMono48: Buffer | Readable): Promise<void>;
  stop(): void;
  readonly playing: boolean;
}

export interface VoiceEnv {
  db: DB;
  llm: Router;
  chat: Chat;
  memory: Memory;
  stt: STT;
  tts: TTS;
  /** Posts to the session's text channel (links and videos that cannot be spoken). */
  post(text: string | null, videos: VideoResult[]): Promise<void>;
  /** Lets a speaker move or dismiss Claudius by voice ("Claudius, geh raus"). Optional seam. */
  control?: (userId: string) => VoiceControl;
  /** Lets a speaker have Claudius ping someone in the voice channel's chat. Optional seam. */
  messenger?: (userId: string) => Messenger;
  /** Muting and kicking in voice, with the speaker as the asker. Optional seam. */
  mod?: (userId: string) => VoiceMod;
}

const GATE = {
  low: 'Answer yes only if someone asks Claudius something or clearly expects his reaction, or talks about him or insults him.',
  normal: 'He is one of the group, not an assistant: answer yes when a friend in his place would chime in, with a joke, a comeback, an opinion, a tease or a fact, also in small talk between others. Answer no when the last lines give nothing to react to.',
  high: 'Answer yes whenever Claudius has anything at all to add, a joke, a jab, a fact or an opinion; no only when he would interrupt for nothing.',
} as const;

interface Pending {
  userId: string;
  userName: string;
  text: string;
  language?: 'de' | 'en';
  /** The transcript lines before this one, for the answering model. */
  context: string[];
  /** When the utterance ended, to log how long the reply took. */
  heardAt: number;
  /** When speech-to-text was done. */
  transcribedAt: number;
}

const DE_WORDS = /[äöüß]|\b(der|die|das|und|ist|nicht|ich|du|wir|ein|eine|mit|auf|für|auch|noch|schon|was|wie)\b/gi;
const EN_WORDS = /\b(the|and|is|not|you|we|an|with|on|for|it|that|what|how|this|are|was|just)\b/gi;
/** The language the reply is written in, so a German answer is never read by an English voice (and back). */
export function replyLanguage(text: string, fallback: 'de' | 'en'): 'de' | 'en' {
  const de = text.match(DE_WORDS)?.length ?? 0;
  const en = text.match(EN_WORDS)?.length ?? 0;
  return de === en ? fallback : de > en ? 'de' : 'en';
}

/** The first sentence, so it can be spoken while the rest is still being synthesized. */
export function firstSentence(text: string): [string, string] {
  const m = text.match(/^(.{20,}?[.!?])\s+(\S.*)$/s);
  return m ? [m[1], m[2]] : [text, ''];
}

/**
 * One voice channel conversation. Audio only ever lives in the buffers passed in here; nothing is written to disk.
 * Transcripts stay in RAM; Chat.handle stores the addressed turns of opted-in users, exactly like text.
 */
export class VoiceSession {
  /** Recent transcript lines for the always-on gate. RAM only. */
  readonly transcript: { name: string; text: string }[] = [];
  private pending: Pending | null = null;
  private responding = false;
  private sinceSpoke = 0;
  private warnedConfig = false;
  /** Set when someone talked over him, so the rest of that reply is not played. */
  private interrupted = false;
  closed = false;
  readonly startedAt = Date.now();
  /** Seconds of speech heard, for /voice. */
  heardSeconds = 0;

  constructor(
    private env: VoiceEnv,
    readonly guildId: string,
    /** Changes when someone drags Claudius into another channel. */
    public channelId: string,
    readonly textChannelId: string,
    readonly io: VoiceIO,
  ) {}

  private settings(): GuildSettings {
    return getSettings(this.env.db, this.guildId);
  }

  private budget(s: GuildSettings) {
    return { guildId: this.guildId, limitUsd: s.limits.dailyCostUsd };
  }

  /** Once per session: a key or region problem is said in the text channel, not only in the log. */
  private async configProblem(e: ConfigError) {
    console.error('voice config:', e.message);
    if (this.warnedConfig) return;
    this.warnedConfig = true;
    await this.env.post(t(this.settings().language, 'voice.err.config', { detail: e.message }), []).catch(() => {});
  }

  /** One finished utterance of one user, 48 kHz stereo PCM. Resolves when it was handled (tests await it). */
  async utterance(userId: string, userName: string, pcm48stereo: Buffer): Promise<void> {
    if (this.closed) return;
    const heardAt = Date.now();
    const sec = seconds(pcm48stereo);
    if (sec < MIN_UTTERANCE_S) return;
    const s = this.settings();
    // the same gates as text: voice off, muted, banned speakers cost nothing and get nothing
    if (!s.features.voice || chatAllowed(s, this.textChannelId) === 'muted' || this.env.memory.isBanned(userId, this.guildId)) return;
    try {
      this.env.llm.assertBudget(this.budget(s));
    } catch (e) {
      if (e instanceof CostLimitError) return; // budget spent: no Whisper call, Claudius stays quiet
      throw e;
    }
    this.heardSeconds += sec;
    let heard;
    try {
      heard = await this.env.stt.transcribe(toWav16kMono(pcm48stereo), s.sttModel);
    } catch (e) {
      if (e instanceof ConfigError) return this.configProblem(e);
      throw e;
    }
    const transcribedAt = Date.now();
    this.env.llm.book({ guildId: this.guildId, userId, purpose: 'stt' }, s.sttModel, sttCost(sec, s.sttModel), sec);
    if (!heard.text) return;
    this.transcript.push({ name: userName, text: heard.text });
    this.transcript.splice(0, Math.max(0, this.transcript.length - TRANSCRIPT_LINES));
    this.sinceSpoke++;

    const wake = hasWakeWord(heard.text);
    console.log(`voice: heard ${sec.toFixed(1)} s from ${userId}, wake word: ${wake ? 'yes' : 'no'}`);
    let text: string | null = null;
    if (wake) {
      // only his name interrupts him: noise, coughs and other people talking do not
      const wasTalking = this.io.playing;
      if (wasTalking && s.voice.bargeIn) {
        this.interrupted = true;
        this.io.stop();
        console.log(`voice: ${userId} said "Claudius" while he was talking, playback stopped`);
      }
      const rest = stripWakeWord(heard.text);
      // "Claudius, stopp" (or just his name while he talks) only silences him; his name alone otherwise gets an answer
      if (isStop(rest) && (wasTalking || rest)) return;
      text = rest || heard.text;
    }
    else if (s.voice.mode === 'always' && (await this.gate(s, userId))) text = heard.text;
    if (text === null) return;
    // a newer request replaces one that is still waiting, so he never answers a stale question
    const context = this.transcript.slice(0, -1).map((l) => `${l.name}: ${l.text}`);
    this.pending = { userId, userName, text, language: heard.language, context, heardAt, transcribedAt };
    if (!this.responding) await this.drain();
  }

  private async gate(s: GuildSettings, userId: string): Promise<boolean> {
    if (s.voice.interjectLevel === 'high' && this.sinceSpoke < 3) return false;
    let raw = '';
    try {
      const res = await this.env.llm.chat(
        {
          model: s.ai.gateModel,
          json: true,
          // room for models that think before answering; 20 tokens left them with an empty answer, which meant "no"
          maxTokens: 300,
          messages: [
            { role: 'system', content: `You decide whether Claudius, an AI friend listening in a Discord voice channel, should say something now. ${GATE[s.voice.interjectLevel]} Reply with JSON {"speak": true|false}.` },
            { role: 'user', content: this.transcript.map((l) => `${l.name}: ${l.text}`).join('\n') },
          ],
        },
        { guildId: this.guildId, userId, purpose: 'gate', limitUsd: s.limits.dailyCostUsd },
      );
      raw = res.content;
    } catch (e) {
      if (e instanceof CostLimitError) return false;
      if (e instanceof ConfigError) return (await this.configProblem(e), false);
      console.error('voice gate failed', e); // a broken gate model must show up in the log, not just keep him silent
      return false;
    }
    let speak = false;
    try {
      speak = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)).speak === true;
    } catch {
      console.warn(`voice gate: no JSON from ${s.ai.gateModel}: ${raw.slice(0, 120)}`);
    }
    console.log(`voice gate (${s.voice.interjectLevel}): ${speak ? 'speak' : 'stay quiet'}`);
    return speak;
  }

  private async drain() {
    this.responding = true;
    try {
      while (this.pending && !this.closed) {
        const p = this.pending;
        this.pending = null;
        await this.respond(p).catch((e) => {
          if (e instanceof CostLimitError) return;
          if (e instanceof ConfigError) return this.configProblem(e);
          console.error('voice reply failed', e);
        });
      }
    } finally {
      this.responding = false;
    }
  }

  private async respond(p: Pending) {
    const r = await this.env.chat.handle(
      { userId: p.userId, userName: p.userName, guildId: this.guildId, channelId: this.textChannelId, text: p.text, voice: true, context: p.context },
      { voice: this.env.control?.(p.userId), messenger: this.env.messenger?.(p.userId), mod: this.env.mod?.(p.userId) },
    );
    const answeredAt = Date.now();
    this.sinceSpoke = 0;
    const links = /https?:\/\//.test(r.text);
    if (links || r.videos.length) await this.env.post(links ? r.text : null, r.videos);
    for (const gif of r.gifs) await this.env.post(gif, []);
    const said = speakable(r.text);
    if (!said || this.closed) return;
    const s = this.settings();
    const lang = replyLanguage(said, p.language ?? s.language);
    const voice = lang === 'en' ? s.voice.voiceEn : s.voice.voiceDe;
    // speak the first sentence while the rest is synthesized, so he starts talking sooner
    const [first, rest] = firstSentence(said);
    this.interrupted = false;
    try {
      const firstAudio = await this.synthesize(first, voice, lang, p.userId);
      if (this.closed) return;
      const restAudio = rest ? this.synthesize(rest, voice, lang, p.userId) : null;
      restAudio?.catch(() => {}); // handled below, after the first part played
      const now = Date.now();
      console.log(
        `voice reply ${now - p.heardAt} ms after the speaker stopped: listen ${p.transcribedAt - p.heardAt}, think ${answeredAt - p.transcribedAt}, voice ${now - answeredAt} (${said.length} chars, first part ${first.length})`,
      );
      await this.io.play(firstAudio);
      if (restAudio && !this.interrupted && !this.closed) {
        const audio = await restAudio;
        if (!this.interrupted && !this.closed) await this.io.play(audio);
      }
    } catch (e) {
      // the answer is paid for already: when speaking fails it goes to the text channel instead
      if (!links) await this.env.post(r.text, []);
      if (e instanceof ConfigError) return this.configProblem(e);
      throw e;
    } finally {
      this.transcript.push({ name: 'Claudius', text: said });
      this.transcript.splice(0, Math.max(0, this.transcript.length - TRANSCRIPT_LINES));
    }
  }

  private async synthesize(text: string, voice: string, lang: 'de' | 'en', userId: string): Promise<Buffer | Readable> {
    this.env.llm.assertBudget(this.budget(this.settings()));
    const audio = await this.env.tts.speak(text, voice, lang);
    this.env.llm.book({ guildId: this.guildId, userId, purpose: 'tts' }, this.env.tts.model, ttsCost(text.length), text.length);
    return audio;
  }

  close() {
    this.closed = true;
    this.pending = null;
    this.io.stop();
  }
}
