import OpenAI from 'openai';
import type { ChatMessage, ChatRequest, ChatResponse, LLM } from './types.js';

/** Any OpenAI-compatible endpoint: Abacus RouteLLM, OpenRouter, OpenAI, Groq, Ollama. */
export class OpenAICompatible implements LLM {
  private client: OpenAI;
  constructor(baseURL: string, apiKey: string) {
    this.client = new OpenAI({ baseURL, apiKey });
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const res = await this.client.chat.completions.create({
      model: req.model,
      messages: req.messages.map(toOpenAI),
      tools: req.tools?.length
        ? req.tools.map((t) => ({ type: 'function' as const, function: t }))
        : undefined,
      max_tokens: req.maxTokens,
      response_format: req.json ? { type: 'json_object' } : undefined,
    });
    const msg = res.choices[0]?.message;
    return {
      content: msg?.content ?? '',
      toolCalls: (msg?.tool_calls ?? [])
        .filter((c) => c.type === 'function')
        .map((c) => ({ id: c.id, name: c.function.name, args: safeJson(c.function.arguments) })),
      usage: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0 },
    };
  }
}

function toOpenAI(m: ChatMessage): OpenAI.Chat.ChatCompletionMessageParam {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant')
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls?.length
        ? m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function' as const,
            function: { name: c.name, arguments: JSON.stringify(c.args) },
          }))
        : undefined,
    };
  return { role: m.role, content: m.content };
}

function safeJson(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}
