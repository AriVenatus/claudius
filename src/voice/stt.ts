import { ConfigError } from '../llm/index.js';

export interface Transcript {
  text: string;
  /** 'de' or 'en' when Whisper recognised one of them. */
  language?: 'de' | 'en';
}

export interface STT {
  readonly model: string;
  /** model: a Whisper model from /settings; defaults to this.model. */
  transcribe(wav: Buffer, model?: string): Promise<Transcript>;
}

/** Whisper reports the language as a code or a name depending on the provider ("de", "german"). */
export function normLang(l: unknown): 'de' | 'en' | undefined {
  const s = String(l ?? '').toLowerCase();
  if (s === 'de' || s === 'german' || s === 'deutsch') return 'de';
  if (s === 'en' || s === 'english') return 'en';
  return undefined;
}

/** Lines Whisper is known to make up from silence or noise (subtitle credits, sign-offs). */
export const PHANTOMS = /^(untertitel(ung)?( im auftrag| von| der)?.*|vielen dank( fürs zuschauen| für ihre aufmerksamkeit)?[.!]?|thanks? for watching[.!]?|thank you[.!]?|tschüss[.!]?|bis zum nächsten mal[.!]?|\.+|♪+)$/i;

/** Groq Whisper over its OpenAI-compatible endpoint. The audio goes up from memory, never from a file. */
export class GroqSTT implements STT {
  readonly model = 'whisper-large-v3-turbo';
  constructor(
    private key: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  async transcribe(wav: Buffer, model = this.model): Promise<Transcript> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav');
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    const r = await this.fetchFn('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
    });
    if (r.status === 401 || r.status === 403) throw new ConfigError(`Groq rejected GROQ_API_KEY (${r.status})`);
    if (!r.ok) throw new Error(`Groq transcription failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { text?: string; language?: string; segments?: { no_speech_prob?: number }[] };
    const text = String(j.text ?? '').trim();
    // Whisper invents lines for breathing, clicks or music; drop them so they cost no gate call and get no answer
    if (j.segments?.length && j.segments.every((s) => (s.no_speech_prob ?? 0) > 0.6)) return { text: '' };
    if (PHANTOMS.test(text)) return { text: '' };
    // the group speaks German and English; "French" or "Icelandic" is Whisper mishearing noise or mumbling, and
    // answering it pulled whole conversations into talk about other languages
    if (j.language && !normLang(j.language)) {
      console.log(`voice: dropped a line Whisper heard as ${j.language}`);
      return { text: '' };
    }
    return { text, language: normLang(j.language) };
  }
}
