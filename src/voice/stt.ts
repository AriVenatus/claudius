import { ConfigError } from '../llm/index.js';

export interface Transcript {
  text: string;
  /** 'de' or 'en' when Whisper recognised one of them. */
  language?: 'de' | 'en';
}

export interface STT {
  readonly model: string;
  transcribe(wav: Buffer): Promise<Transcript>;
}

/** Whisper reports the language as a code or a name depending on the provider ("de", "german"). */
export function normLang(l: unknown): 'de' | 'en' | undefined {
  const s = String(l ?? '').toLowerCase();
  if (s === 'de' || s === 'german' || s === 'deutsch') return 'de';
  if (s === 'en' || s === 'english') return 'en';
  return undefined;
}

/** Groq Whisper over its OpenAI-compatible endpoint. The audio goes up from memory, never from a file. */
export class GroqSTT implements STT {
  readonly model = 'whisper-large-v3-turbo';
  constructor(
    private key: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  async transcribe(wav: Buffer): Promise<Transcript> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav');
    form.append('model', this.model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    const r = await this.fetchFn('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
    });
    if (r.status === 401 || r.status === 403) throw new ConfigError(`Groq rejected GROQ_API_KEY (${r.status})`);
    if (!r.ok) throw new Error(`Groq transcription failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { text?: string; language?: string };
    return { text: String(j.text ?? '').trim(), language: normLang(j.language) };
  }
}
