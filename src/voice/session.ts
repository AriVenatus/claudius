import { readFileSync } from 'node:fs';
import type { Chat } from '../chat.js';
import type { DB } from '../db/index.js';
import { ConfigError, CostLimitError, type Router } from '../llm/index.js';
import { getSettings, type GuildSettings } from '../settings.js';
import type { VoiceControl } from '../tools/index.js';
import type { VideoResult } from '../tools/web.js';
import { seconds, toWav16kMono } from './audio.js';
import type { STT } from './stt.js';
import { speakable, type TTS } from './tts.js';

const VOICE_PRICES = JSON.parse(readFileSync(new URL('../../config/prices.json', import.meta.url), 'utf8'))._voice as {
  sttPerHour: number;
  sttMinSeconds: number;
  ttsPerMillionChars: number;
};
export const sttCost = (sec: number) => (Math.max(sec, VOICE_PRICES.sttMinSeconds) / 3600) * VOICE_PRICES.sttPerHour;
export const ttsCost = (chars: number) => (chars * VOICE_PRICES.ttsPerMillionChars) / 1e6;

/** Shorter sounds (a cough, a click) are dropped before they cost a Whisper call billed at 10 s. */
export const MIN_UTTERANCE_S = 0.4;
const TRANSCRIPT_LINES = 10;

/** Whisper writes the name in several ways; "Claudia" must not count. */
const WAKE = /\b(c|k)laudi(us|o)\b[\s,.!?:;-]*/i;
export const hasWakeWord = (text: string) => WAKE.test(text);
export const stripWakeWord = (text: string) => text.replace(WAKE, '').replace(/^\s*(hey|hi|hallo|ok|okay|yo)[\s,.!]*$/i, '').trim();

/** The audio side of a session: the Discord adapter in production, a fake in tests. */
export interface VoiceIO {
  /** Plays 48 kHz mono PCM; resolves when it finished or was stopped. */
  play(pcmMono48: Buffer): Promise<void>;
  stop(): void;
  readonly playing: boolean;
}

export interface VoiceEnv {
  db: DB;
  llm: Router;
  chat: Chat;
  stt: STT;
  tts: TTS;
  /** Posts to the session's text channel (links and videos that cannot be spoken). */
  post(text: string | null, videos: VideoResult[]): Promise<void>;
  /** Lets a speaker move or dismiss Claudius by voice ("Claudius, geh raus"). Optional seam. */
  control?: (userId: string) => VoiceControl;
}

const GATE = {
  low: 'Answer yes only if someone asks Claudius something or clearly expects his reaction.',
  normal: 'Answer yes if Claudius can add something useful or genuinely funny; no for small talk between others.',
  high: 'Answer yes whenever Claudius has something to add, a joke, a fact or an opinion; no only when he would interrupt for nothing.',
} as const;

interface Pending {
  userId: string;
  userName: string;
  text: string;
  language?: 'de' | 'en';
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
  closed = false;
  readonly startedAt = Date.now();
  /** Seconds of speech heard, for /voice. */
  heardSeconds = 0;

  constructor(
    private env: VoiceEnv,
    readonly guildId: string,
    readonly channelId: string,
    readonly textChannelId: string,
    readonly io: VoiceIO,
  ) {}

  private settings(): GuildSettings {
    return getSettings(this.env.db, this.guildId);
  }

  private budget(s: GuildSettings) {
    return { guildId: this.guildId, limitUsd: s.limits.dailyCostUsd };
  }

  /** Discord says someone started speaking: with barge-in on, Claudius stops talking. */
  speakingStarted(_userId: string) {
    if (this.io.playing && this.settings().voice.bargeIn) this.io.stop();
  }

  /** One finished utterance of one user, 48 kHz stereo PCM. Resolves when it was handled (tests await it). */
  async utterance(userId: string, userName: string, pcm48stereo: Buffer): Promise<void> {
    if (this.closed) return;
    const sec = seconds(pcm48stereo);
    if (sec < MIN_UTTERANCE_S) return;
    const s = this.settings();
    try {
      this.env.llm.assertBudget(this.budget(s));
    } catch (e) {
      if (e instanceof CostLimitError) return; // budget spent: no Whisper call, Claudius stays quiet
      throw e;
    }
    this.heardSeconds += sec;
    const t = await this.env.stt.transcribe(toWav16kMono(pcm48stereo));
    this.env.llm.book({ guildId: this.guildId, userId, purpose: 'stt' }, this.env.stt.model, sttCost(sec), sec);
    if (!t.text) return;
    this.transcript.push({ name: userName, text: t.text });
    this.transcript.splice(0, Math.max(0, this.transcript.length - TRANSCRIPT_LINES));
    this.sinceSpoke++;

    let text: string | null = null;
    if (hasWakeWord(t.text)) text = stripWakeWord(t.text) || t.text;
    else if (s.voice.mode === 'always' && (await this.gate(s, userId))) text = t.text;
    if (text === null) return;
    // a newer request replaces one that is still waiting, so he never answers a stale question
    this.pending = { userId, userName, text, language: t.language };
    if (!this.responding) await this.drain();
  }

  private async gate(s: GuildSettings, userId: string): Promise<boolean> {
    if (s.voice.interjectLevel === 'high' && this.sinceSpoke < 3) return false;
    const res = await this.env.llm.chat(
      {
        model: s.ai.gateModel,
        json: true,
        maxTokens: 20,
        messages: [
          { role: 'system', content: `You decide whether Claudius, an AI friend listening in a Discord voice channel, should say something now. ${GATE[s.voice.interjectLevel]} Reply with JSON {"speak": true|false}.` },
          { role: 'user', content: this.transcript.map((l) => `${l.name}: ${l.text}`).join('\n') },
        ],
      },
      { guildId: this.guildId, userId, purpose: 'gate', limitUsd: s.limits.dailyCostUsd },
    );
    try {
      return JSON.parse(res.content.slice(res.content.indexOf('{'), res.content.lastIndexOf('}') + 1)).speak === true;
    } catch {
      return false;
    }
  }

  private async drain() {
    this.responding = true;
    try {
      while (this.pending && !this.closed) {
        const p = this.pending;
        this.pending = null;
        await this.respond(p).catch((e) => {
          if (e instanceof CostLimitError) return;
          if (e instanceof ConfigError) console.error('voice config:', e.message);
          else console.error('voice reply failed', e);
        });
      }
    } finally {
      this.responding = false;
    }
  }

  private async respond(p: Pending) {
    const r = await this.env.chat.handle(
      { userId: p.userId, userName: p.userName, guildId: this.guildId, channelId: this.textChannelId, text: p.text, voice: true },
      { voice: this.env.control?.(p.userId) },
    );
    this.sinceSpoke = 0;
    const links = /https?:\/\//.test(r.text);
    if (links || r.videos.length) await this.env.post(links ? r.text : null, r.videos);
    const said = speakable(r.text);
    if (!said || this.closed) return;
    const s = this.settings();
    this.env.llm.assertBudget(this.budget(s));
    const lang = p.language ?? s.language;
    const voice = lang === 'en' ? s.voice.voiceEn : s.voice.voiceDe;
    const audio = await this.env.tts.speak(said, voice);
    this.env.llm.book({ guildId: this.guildId, userId: p.userId, purpose: 'tts' }, this.env.tts.model, ttsCost(said.length), said.length);
    if (!this.closed) await this.io.play(audio);
  }

  close() {
    this.closed = true;
    this.pending = null;
    this.io.stop();
  }
}
