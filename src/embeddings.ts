import OpenAI from 'openai';

export interface Embedder {
  /** Stable id stored with the vectors; a change triggers re-indexing. */
  id: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

/** Local multilingual model via transformers.js (runs on CPU, downloads ~120 MB once into MODEL_CACHE). */
export class LocalEmbedder implements Embedder {
  id: string;
  private pipe: Promise<any> | undefined;
  constructor(private model = 'Xenova/multilingual-e5-small') {
    this.id = `local:${model}`;
  }
  async embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
    this.pipe ??= import('@huggingface/transformers').then((t) => {
      if (process.env.MODEL_CACHE) t.env.cacheDir = process.env.MODEL_CACHE;
      return t.pipeline('feature-extraction', this.model, { dtype: 'q8' }); // q8: ~120 MB instead of ~450 MB
    });
    const pipe = await this.pipe;
    // e5 models expect these prefixes
    const out = await pipe(texts.map((t) => `${kind}: ${t}`), { pooling: 'mean', normalize: true });
    const dims = out.dims[1];
    return texts.map((_, i) => new Float32Array(out.data.slice(i * dims, (i + 1) * dims)));
  }
}

/** Any OpenAI-compatible embeddings endpoint. */
export class ApiEmbedder implements Embedder {
  id: string;
  private client: OpenAI;
  constructor(baseURL: string, apiKey: string, private model: string) {
    this.client = new OpenAI({ baseURL, apiKey });
    this.id = `api:${model}`;
  }
  async embed(texts: string[]): Promise<Float32Array[]> {
    const res = await this.client.embeddings.create({ model: this.model, input: texts });
    return res.data.map((d) => normalize(Float32Array.from(d.embedding)));
  }
}

/** Deterministic bag-of-words hashing embedder for tests: shared words give similar vectors. */
export class HashEmbedder implements Embedder {
  id = 'hash:64';
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => {
      const v = new Float32Array(64);
      for (const w of t.toLowerCase().match(/\p{L}+/gu) ?? []) {
        let h = 0;
        for (const c of w) h = (h * 31 + c.codePointAt(0)!) >>> 0;
        v[h % 64] += 1;
      }
      return normalize(v);
    });
  }
}

function normalize(v: Float32Array): Float32Array {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
export const fromBlob = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
