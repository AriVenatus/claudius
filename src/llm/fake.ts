import type { ChatRequest, ChatResponse, LLM } from './types.js';

type Script = (req: ChatRequest) => Partial<ChatResponse> | string;

/**
 * Offline provider for tests and for running the bot without an API key (model "fake").
 * Without a script it echoes the last user line, and answers JSON requests with "{}".
 */
export class FakeLLM implements LLM {
  calls: ChatRequest[] = [];
  private queue: Script[] = [];
  constructor(private fallback?: Script) {}

  /** Queue one scripted answer; queued answers are used before the fallback. */
  push(s: Script | Partial<ChatResponse> | string): this {
    this.queue.push(typeof s === 'function' ? s : () => s);
    return this;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    this.calls.push(structuredClone(req));
    const script = this.queue.shift() ?? this.fallback;
    const out = script ? script(req) : defaultAnswer(req);
    const r = typeof out === 'string' ? { content: out } : out;
    return { content: r.content ?? '', toolCalls: r.toolCalls ?? [], usage: r.usage ?? { input: 10, output: 5 } };
  }
}

function defaultAnswer(req: ChatRequest): string {
  if (req.json) return '{}';
  const last = [...req.messages].reverse().find((m) => m.role === 'user');
  return `(fake) ${last?.content.slice(0, 200) ?? ''}`;
}
