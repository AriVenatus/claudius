import Anthropic from '@anthropic-ai/sdk';
import type { ChatRequest, ChatResponse, LLM } from './types.js';

/** Native Claude API. Selected with a model name prefixed "anthropic:". */
export class AnthropicLLM implements LLM {
  private client: Anthropic;
  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const messages: Anthropic.MessageParam[] = [];
    for (const m of req.messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        // consecutive tool results go into one user turn
        const block = { type: 'tool_result' as const, tool_use_id: m.toolCallId, content: m.content };
        const last = messages.at(-1);
        if (last?.role === 'user' && Array.isArray(last.content) && last.content[0]?.type === 'tool_result')
          last.content.push(block);
        else messages.push({ role: 'user', content: [block] });
      } else if (m.role === 'assistant') {
        const content: Anthropic.ContentBlockParam[] = [];
        if (m.content) content.push({ type: 'text', text: m.content });
        for (const c of m.toolCalls ?? []) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
        messages.push({ role: 'assistant', content });
      } else messages.push({ role: 'user', content: m.content });
    }
    const res = await this.client.messages.create({
      model: req.model,
      max_tokens: req.maxTokens ?? 1024,
      system: req.json ? `${system}\n\nAnswer with one JSON object only.` : system,
      messages,
      tools: req.tools?.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Tool.InputSchema,
      })),
    });
    let text = '';
    const toolCalls = [];
    for (const b of res.content) {
      if (b.type === 'text') text += b.text;
      if (b.type === 'tool_use') toolCalls.push({ id: b.id, name: b.name, args: b.input as Record<string, unknown> });
    }
    return { content: text, toolCalls, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
  }
}
