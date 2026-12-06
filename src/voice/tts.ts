import { ConfigError } from '../llm/index.js';

export interface TTS {
  readonly model: string;
  /** Returns 48 kHz mono s16le PCM. */
  speak(text: string, voice: string): Promise<Buffer>;
}

/** Azure voice ids, incl. HD voices like de-DE-Seraphina:DragonHDLatestNeural. */
export const VOICE_NAME = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z:]+Neural$/;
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

  async speak(text: string, voice: string): Promise<Buffer> {
    const lang = voice.split('-').slice(0, 2).join('-');
    const ssml = `<speak version='1.0' xml:lang='${lang}'><voice name='${esc(voice)}'>${esc(text)}</voice></speak>`;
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
    if (!r.ok) throw new Error(`Azure TTS failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return Buffer.from(await r.arrayBuffer());
  }
}
