import { readFileSync } from 'node:fs';
import type { DB } from '../db/index.js';
import { getSettings } from '../settings.js';
import { AnthropicLLM } from './anthropic.js';
import { FakeLLM } from './fake.js';
import { OpenAICompatible } from './openai.js';
import type { ChatRequest, ChatResponse, LLM } from './types.js';

const prices: Record<string, [number, number]> = JSON.parse(
  readFileSync(new URL('../../config/prices.json', import.meta.url), 'utf8'),
);

export interface LLMEnv {
  baseUrl?: string;
  apiKey?: string;
  anthropicKey?: string;
  /** Enables "groq:<model>" names (the same key voice uses for Whisper). */
  groqKey?: string;
  /** Route every model to the fake provider (LLM_FAKE=1), to try the bot without an API key. */
  allFake?: boolean;
}

export class CostLimitError extends Error {}
/** Missing provider key or similar: the message names what to set. */
export class ConfigError extends Error {}

const warnedPrice = new Set<string>();

export function costUsd(model: string, input: number, output: number): number {
  if (!prices[model] && !warnedPrice.has(model)) {
    warnedPrice.add(model);
    console.warn(`no price for model "${model}" in config/prices.json; using "default"`);
  }
  const [pin, pout] = prices[model] ?? prices.default;
  return (input * pin + output * pout) / 1e6;
}

/** Today's date (YYYY-MM-DD) in a time zone: the daily limit resets at local midnight. */
export function today(timeZone = 'UTC', now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Today in the server's configured time zone (DMs use the 'dm' settings). */
export const guildToday = (db: DB, guildId: string | null) => today(getSettings(db, guildId).timezone);

export function spentTotal(db: DB, guildId: string | null): number {
  return (db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM usage WHERE guild_id IS ?').get(guildId) as { s: number }).s;
}

export function spentToday(db: DB, guildId: string | null): number {
  return (
    db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM usage WHERE guild_id IS ? AND day = ?').get(guildId, guildToday(db, guildId)) as {
      s: number;
    }
  ).s;
}

/**
 * Routes a model name to a provider and records cost:
 * "fake" -> FakeLLM, "anthropic:<model>" -> native Claude API, "groq:<model>" -> Groq, anything else -> OpenAI-compatible endpoint.
 */
export class Router {
  private openai?: LLM;
  private anthropic?: LLM;
  private groq?: LLM;
  private allFake: boolean;
  private inFlight = new Map<string, number>();
  private dmSpent = new Map<string, number>();
  private warnedNoUsage = new Set<string>();
  constructor(
    private db: DB,
    env: LLMEnv,
    public fake: FakeLLM = new FakeLLM(),
  ) {
    this.allFake = !!env.allFake;
    if (env.baseUrl && env.apiKey) this.openai = new OpenAICompatible(env.baseUrl, env.apiKey);
    if (env.anthropicKey) this.anthropic = new AnthropicLLM(env.anthropicKey);
    if (env.groqKey) this.groq = new OpenAICompatible('https://api.groq.com/openai/v1', env.groqKey);
  }

  /** Throws CostLimitError when the server's budget for today is spent (also counts calls still running). */
  assertBudget(ctx: { guildId: string | null; limitUsd: number }): void {
    if (spentToday(this.db, ctx.guildId) + (this.inFlight.get(ctx.guildId ?? 'dm') ?? 0) >= ctx.limitUsd) throw new CostLimitError('daily cost limit reached');
  }

  /** Book a cost that is not an LLM call (speech to text, text to speech). input/output are units, e.g. seconds or characters. */
  book(ctx: { guildId: string | null; userId?: string; purpose: string }, model: string, usd: number, input = 0, output = 0): void {
    const optedIn = ctx.userId && this.db.prepare('SELECT 1 FROM users WHERE id = ? AND opted_in = 1').get(ctx.userId);
    this.db
      .prepare('INSERT INTO usage(guild_id, user_id, model, purpose, input_tokens, output_tokens, cost_usd, day, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(ctx.guildId, optedIn ? ctx.userId : null, model, ctx.purpose, Math.round(input), Math.round(output), usd, guildToday(this.db, ctx.guildId), Date.now());
  }

  async chat(
    req: ChatRequest,
    ctx: { guildId: string | null; userId?: string; purpose: string; limitUsd: number },
  ): Promise<ChatResponse> {
    // Calls still running count with a worst-case estimate, so parallel requests cannot overshoot the limit much.
    const key = ctx.guildId ?? 'dm';
    const day = guildToday(this.db, ctx.guildId);
    if (spentToday(this.db, ctx.guildId) + (this.inFlight.get(key) ?? 0) >= ctx.limitUsd) throw new CostLimitError('daily cost limit reached');
    // DMs share one budget, so one person may use at most a quarter of it per day (kept in RAM, not stored)
    const dmKey = !ctx.guildId && ctx.userId ? `${day}:${ctx.userId}` : null;
    if (dmKey && (this.dmSpent.get(dmKey) ?? 0) >= ctx.limitUsd / 4) throw new CostLimitError('daily DM limit per user reached');
    let llm: LLM | undefined;
    let model = req.model;
    let apiModel = model; // groq keeps its prefix in prices and usage, the API wants the bare name
    if (model === 'fake' || this.allFake) llm = this.fake;
    else if (model.startsWith('anthropic:')) {
      llm = this.anthropic;
      model = apiModel = model.slice('anthropic:'.length);
    } else if (model.startsWith('groq:')) {
      llm = this.groq;
      apiModel = model.slice('groq:'.length);
    } else llm = this.openai ?? this.anthropic; // only ANTHROPIC_API_KEY set: plain model names go to Claude
    if (!llm) throw new ConfigError(`no provider configured for model "${req.model}" (check LLM_BASE_URL/LLM_API_KEY, ANTHROPIC_API_KEY or GROQ_API_KEY)`);
    const estimate = costUsd(model, JSON.stringify(req.messages).length / 3, req.maxTokens ?? 1024);
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + estimate);
    let res: ChatResponse;
    try {
      res = await llm.chat({ ...req, model: apiModel });
    } catch (e: any) {
      const status = e?.status ?? e?.statusCode;
      if (status === 404 || ((status === 400 || status === 422) && /model/i.test(String(e?.message))))
        throw new ConfigError(`model "${model}" is not available at your provider; set the model names in /einstellungen → KI & Modelle`);
      if (status === 401 || status === 403) throw new ConfigError(`your provider rejected the API key (${status}); check LLM_API_KEY / ANTHROPIC_API_KEY / GROQ_API_KEY`);
      throw e;
    } finally {
      this.inFlight.set(key, (this.inFlight.get(key) ?? 0) - estimate);
    }
    if (!res.usage.input && !res.usage.output && !this.warnedNoUsage.has(model)) {
      this.warnedNoUsage.add(model);
      console.warn(`model "${model}" returned no token usage; the daily cost limit cannot count it`);
    }
    // usage keeps the user id only for opted-in users; everyone else is counted anonymously
    const optedIn = ctx.userId && this.db.prepare('SELECT 1 FROM users WHERE id = ? AND opted_in = 1').get(ctx.userId);
    if (dmKey) {
      if (![...this.dmSpent.keys()].every((k) => k.startsWith(day))) this.dmSpent.clear();
      this.dmSpent.set(dmKey, (this.dmSpent.get(dmKey) ?? 0) + costUsd(model, res.usage.input, res.usage.output));
    }
    this.db
      .prepare(
        'INSERT INTO usage(guild_id, user_id, model, purpose, input_tokens, output_tokens, cost_usd, day, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      )
      .run(ctx.guildId, optedIn ? ctx.userId : null, model, ctx.purpose, res.usage.input, res.usage.output,
        costUsd(model, res.usage.input, res.usage.output), day, Date.now());
    return res;
  }
}
