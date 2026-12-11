import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { ConfigError } from '../llm/index.js';

export interface TTS {
  readonly model: string;
  /** Returns 48 kHz mono s16le PCM, as a buffer or a stream that is still arriving. lang: the language of the text. */
  speak(text: string, voice: string, lang?: 'de' | 'en'): Promise<Buffer | Readable>;
  /** The voice names this account can use, when the provider can list them. */
  voices?(): Promise<string[]>;
}

/** Azure voice ids, incl. HD and MAI voices like de-DE-Seraphina:DragonHDLatestNeural or de-DE-Klaus:MAI-Voice-2.1. */
export const VOICE_NAME = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z][\w:.-]{1,80}$/;
/** A voice for the German slot speaks German (or is multilingual), and the same for English. */
export const fitsSlot = (voice: string, lang: 'de' | 'en') => VOICE_NAME.test(voice) && (voice.startsWith(`${lang}-`) || /Multilingual/.test(voice));

const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

/** What can be read out: no links, no markdown, no emoji codes. Links go to the text channel instead. */
export function speakable(text: string): string {
  const clean = text
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, '')
    .replace(/[*_`#>|~]/g, '')
    .replace(/\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length <= MAX_SPOKEN ? clean : cutAtSentence(clean);
}

const MAX_SPOKEN = 600;
/** Cut a long reply after its last full sentence that fits, never mid-word. */
function cutAtSentence(text: string): string {
  const head = text.slice(0, MAX_SPOKEN);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  return end > 0 ? head.slice(0, end + 1) : head.slice(0, head.lastIndexOf(' ')).trim() + '…';
}

/** Azure neural text to speech over REST, raw 48 kHz PCM so nothing needs ffmpeg. */
export class AzureTTS implements TTS {
  readonly model = 'azure-neural-tts';
  constructor(
    private key: string,
    private region: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  private voiceList?: Promise<string[]>;

  /** The region's voice list, fetched once. */
  voices(): Promise<string[]> {
    this.voiceList ??= this.fetchFn(`https://${this.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, { headers: { 'Ocp-Apim-Subscription-Key': this.key } })
      .then(async (r) => (r.ok ? ((await r.json()) as { ShortName: string }[]).map((v) => v.ShortName) : []))
      .catch(() => []);
    return this.voiceList.then((l) => {
      if (!l.length) this.voiceList = undefined; // a failed lookup is retried next time
      return l;
    });
  }

  async speak(text: string, voice: string, lang?: 'de' | 'en'): Promise<Buffer | Readable> {
    const voiceLocale = voice.split('-').slice(0, 2).join('-');
    // a multilingual voice reads German with an English accent unless told the language of the text
    const textLocale = lang === 'de' ? 'de-DE' : lang === 'en' ? 'en-US' : voiceLocale;
    const body = textLocale !== voiceLocale ? `<lang xml:lang='${textLocale}'>${esc(text)}</lang>` : esc(text);
    const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='${voiceLocale}'><voice name='${esc(voice)}'>${body}</voice></speak>`;
    const r = await this.fetchFn(`https://${this.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': this.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'raw-48khz-16bit-mono-pcm',
        'User-Agent': 'claudius-discord-bot',
      },
      body: ssml,
    });
    if (r.status === 401 || r.status === 403) throw new ConfigError(`Azure rejected AZURE_SPEECH_KEY or AZURE_SPEECH_REGION (${r.status})`);
    if (r.status === 400) throw new ConfigError(`Azure does not accept the voice ${voice} in region ${this.region} (400); pick another one in /settings, Voice`);
    if (!r.ok) throw new Error(`Azure TTS failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    // stream: playback starts with the first bytes instead of after the whole clip
    return r.body ? Readable.fromWeb(r.body as unknown as WebReadableStream) : Buffer.from(await r.arrayBuffer());
  }
}

/** Hermes Agent's text to speech through the hermes-audio-api plugin. Hermes picks provider and voice; `voice` is ignored. */
export class HermesTTS implements TTS {
  readonly model = 'hermes-tts';
  constructor(
    private baseUrl: string,
    private key: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  async speak(text: string): Promise<Buffer> {
    const r = await this.fetchFn(`${this.baseUrl.replace(/\/+$/, '')}/v1/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text, response_format: 'pcm' }),
    });
    if (r.status === 401 || r.status === 403) throw new ConfigError(`Hermes rejected HERMES_AUDIO_KEY (${r.status})`);
    if (!r.ok) throw new Error(`Hermes TTS failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    // shortcut: the plugin answers in one piece (no streaming), so playback waits for the whole clip
    return upsample24to48(Buffer.from(await r.arrayBuffer()));
  }
}

/** The plugin's pcm is 24 kHz mono s16le; Discord wants 48 kHz. Linear interpolation, one sample in between. */
export function upsample24to48(pcm: Buffer): Buffer {
  const n = Math.floor(pcm.length / 2);
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    const s = pcm.readInt16LE(i * 2);
    const next = i + 1 < n ? pcm.readInt16LE(i * 2 + 2) : s;
    out.writeInt16LE(s, i * 4);
    out.writeInt16LE(Math.round((s + next) / 2), i * 4 + 2);
  }
  return out;
}
