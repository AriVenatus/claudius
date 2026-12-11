import type { DB } from './db/index.js';
import { CostLimitError, type Router } from './llm/index.js';
import type { ChatMessage } from './llm/types.js';
import { DM, type Memory, type Profile } from './memory.js';
import { buildSystemPrompt } from './prompt.js';
import { getSettings } from './settings.js';
import { enabledTools, runTool, type ToolCtx, type VoiceControl } from './tools/index.js';
import type { Messenger } from './tools/messenger.js';
import type { VoiceMod } from './tools/moderation.js';
import type { Timers } from './tools/timers.js';
import type { VideoResult } from './tools/web.js';

export interface Incoming {
  userId: string;
  userName: string;
  guildId: string | null;
  channelId: string;
  text: string;
  /** Spoken in a voice channel: short answers, no markdown. */
  voice?: boolean;
  /** What was just said around this turn (voice channel lines). Sent to the model, never stored. */
  context?: string[];
  /** The server's own emojis as <:name:id>, so he can use them in text and reactions. */
  emojis?: string[];
}

export interface Reply {
  /** Empty when Claudius only reacted with an emoji. */
  text: string;
  videos: VideoResult[];
  gifs: string[];
}

interface Line {
  userId: string;
  name: string;
  role: 'user' | 'assistant';
  content: string;
}

const SHORT_TERM = 20;
const MAX_TOOL_ROUNDS = 4;
/** Facts this much less similar than the best match are left out of the prompt. */
export const FACT_SPREAD = 0.06;
const UPDATE_EVERY = 8; // unprocessed user messages before the profile model runs
const IDLE_FLUSH_MS = 10 * 60_000; // also update memory after 10 min of silence, so short chats are remembered

export class Chat {
  /** Short-term context per channel, RAM only, never written to disk. */
  private recent = new Map<string, Line[]>();
  private updating = new Set<string>();
  private idle = new Map<string, NodeJS.Timeout>();

  constructor(
    private db: DB,
    private llm: Router,
    private memory: Memory,
    private timers: Timers,
    private keys: { tavily?: string; youtube?: string; giphy?: string },
    /** Display and user names of a server's members, to keep notes about individuals out of the group note. */
    private memberNames: (guildId: string) => string[] = () => [],
  ) {}

  private remember(channelId: string, line: Line) {
    const l = this.recent.get(channelId) ?? [];
    l.push(line);
    this.recent.set(channelId, l.slice(-SHORT_TERM));
  }

  private scheduleIdleFlush(userId: string) {
    clearTimeout(this.idle.get(userId));
    const t = setTimeout(() => {
      this.idle.delete(userId);
      void this.updateMemory(userId).catch(logUpdateError);
    }, IDLE_FLUSH_MS);
    t.unref();
    this.idle.set(userId, t);
  }

  /** Drop a user's lines from short-term context and pending memory work (used by /vergiss). */
  forgetRecent(userId: string) {
    clearTimeout(this.idle.get(userId));
    this.idle.delete(userId);
    for (const [k, l] of this.recent) this.recent.set(k, l.filter((x) => x.userId !== userId));
  }

  async handle(m: Incoming, opts: { fetch?: typeof fetch; now?: number; voice?: VoiceControl; messenger?: Messenger; mod?: VoiceMod; react?: (emoji: string) => Promise<void> } = {}): Promise<Reply> {
    const s = getSettings(this.db, m.guildId);
    const optedIn = this.memory.isOptedIn(m.userId);
    const profile: Profile = optedIn ? this.memory.getProfile(m.userId) : {};
    // a short line ("und du?") says little: search with the speaker's own last two lines too, never other people's,
    // or another person's topic pulls up this person's facts and he mixes the two up
    const own = (this.recent.get(m.channelId) ?? []).filter((l) => l.role === 'user' && l.userId === m.userId).slice(-2);
    const query = [...own.map((l) => l.content), m.text].join('\n');
    const facts = optedIn ? await this.memory.searchFacts(m.userId, query, 8, m.guildId, FACT_SPREAD) : [];
    const episodes = optedIn ? this.memory.recentEpisodes(m.userId, 3, m.guildId) : [];

    const system = buildSystemPrompt({
      lang: s.language,
      personaOverride: s.persona,
      userName: m.userName,
      optedIn,
      profile,
      facts,
      episodes,
      groupNote: s.features.groupNote ? this.memory.getGroupNote(m.guildId) : '',
      now: new Date(opts.now ?? Date.now()),
      timezone: s.timezone,
      voice: m.voice,
      emojis: m.emojis,
    });

    const history: ChatMessage[] = (this.recent.get(m.channelId) ?? []).map((l) =>
      l.role === 'assistant' ? { role: 'assistant', content: l.content } : { role: 'user', content: `${l.name}: ${l.content}` },
    );
    const around: ChatMessage[] = m.context?.length ? [{ role: 'user', content: `(Said just before in the voice channel, not to you:)\n${m.context.join('\n')}` }] : [];
    const messages: ChatMessage[] = [{ role: 'system', content: system }, ...history, ...around, { role: 'user', content: `${m.userName}: ${m.text}` }];

    let reacted = false;
    const ctx: ToolCtx = { userId: m.userId, guildId: m.guildId, channelId: m.channelId, settings: s, timers: this.timers, keys: this.keys, videos: [] as VideoResult[], gifs: [] as string[], fetch: opts.fetch, now: opts.now, voice: opts.voice, messenger: opts.messenger, mod: opts.mod,
      react: opts.react ? async (emoji: string) => (await opts.react!(emoji), (reacted = true), 'Reacted.') : undefined };
    // GIFs belong to typed chat only, never to a voice conversation
    const tools = enabledTools(s).filter((t) => !(m.voice && t.name === 'send_gif')).map(({ name, description, parameters }) => ({ name, description, parameters }));
    const cost = { guildId: m.guildId, userId: m.userId, purpose: 'chat', limitUsd: s.limits.dailyCostUsd };

    let text = '';
    for (let round = 0; ; round++) {
      const res = await this.llm.chat({ model: s.ai.chatModel, messages, tools: round < MAX_TOOL_ROUNDS ? tools : undefined, maxTokens: 800 }, cost);
      // round >= MAX_TOOL_ROUNDS: a model that keeps asking for tools gets cut off instead of looping
      if (!res.toolCalls.length || round >= MAX_TOOL_ROUNDS) {
        text = res.content.trim();
        break;
      }
      messages.push({ role: 'assistant', content: res.content, toolCalls: res.toolCalls });
      for (const c of res.toolCalls)
        messages.push({ role: 'tool', toolCallId: c.id, name: c.name, content: m.voice && c.name === 'send_gif' ? 'Tool send_gif is not available.' : await runTool(c.name, c.args, ctx) });
    }

    this.remember(m.channelId, { userId: m.userId, name: m.userName, role: 'user', content: m.text });
    this.remember(m.channelId, { userId: m.userId, name: 'Claudius', role: 'assistant', content: text });
    if (optedIn) {
      this.memory.recordMessage(m.userId, m.guildId, m.channelId, 'user', m.text);
      this.memory.recordMessage(m.userId, m.guildId, m.channelId, 'assistant', text);
      if (this.memory.unprocessed(m.userId).filter((x) => x.role === 'user').length >= UPDATE_EVERY) void this.updateMemory(m.userId).catch(logUpdateError);
      else this.scheduleIdleFlush(m.userId);
    }
    // the model often still says "Bin drin." after a join the reaction already confirmed; drop such a one-liner,
    // keep anything longer or a question (the user may have asked something else too)
    if (ctx.confirmedByReaction && text.length <= 60 && !text.includes('?')) text = '';
    return { text: text || (reacted ? '' : '…'), videos: ctx.videos, gifs: ctx.gifs };
  }

  /**
   * Let the profile model turn unprocessed messages into facts, a style profile, an episode and the group note.
   * Messages are processed per place (each server, and DMs separately): a server's group note is only ever built
   * from that server's messages, never from DMs or other servers.
   */
  async updateMemory(userId: string): Promise<void> {
    if (this.updating.has(userId) || !this.memory.isOptedIn(userId)) return;
    this.updating.add(userId);
    try {
      const msgs = this.memory.unprocessed(userId);
      const places = [...new Set(msgs.map((x) => x.guild_id))];
      for (const place of places) {
        const part = msgs.filter((x) => x.guild_id === place);
        if (!(await this.updateFrom(userId, place, part))) return; // /vergiss ran meanwhile
      }
    } finally {
      this.updating.delete(userId);
    }
  }

  private async updateFrom(userId: string, guildId: string | null, msgs: { id: number; role: string; content: string }[]): Promise<boolean> {
    const s = getSettings(this.db, guildId);
    const place = guildId ?? DM;
    const known = await this.memory.factsForUpdate(userId, place, msgs.filter((x) => x.role === 'user').map((x) => x.content).join('\n'));
    const res = await this.llm.chat(
      {
        model: s.ai.profileModel,
        json: true,
        maxTokens: 800,
        messages: [
          { role: 'system', content: guildId ? MEMORY_PROMPT : MEMORY_PROMPT_DM },
          {
            role: 'user',
            content: JSON.stringify({
              today: new Date().toISOString().slice(0, 10),
              current_profile: this.memory.getProfile(userId),
              known_facts: known,
              ...(guildId ? { current_group_note: this.memory.getGroupNotePart(guildId, userId) } : {}),
              conversation: msgs.map((x) => ({ role: x.role === 'user' ? 'user' : 'claudius', text: x.content })),
            }),
          },
        ],
      },
      { guildId, userId, purpose: 'profile', limitUsd: s.limits.dailyCostUsd },
    );
    const out = parseMemoryJson(res.content);
    const vecs = out.facts.length ? await this.memory.embedder.embed(out.facts, 'passage') : [];
    // only ids that were shown to the model may be changed
    const knownIds = new Set(known.map((f) => f.id));
    const changes = out.update.filter((x) => knownIds.has(x.id));
    const changeVecs = changes.length ? await this.memory.embedder.embed(changes.map((x) => x.text), 'passage') : [];
    // A DM may teach how someone teases and which language they use, but the free-text tone is shown in servers,
    // so it is only learned from server conversations.
    const keep = guildId ? ['tone', 'insults', 'language'] : ['insults', 'language'];
    const profile = out.profile && (Object.fromEntries(Object.entries(out.profile).filter(([k, v]) => v !== undefined && keep.includes(k))) as Profile);
    return this.memory.applyUpdate(userId, {
      place,
      facts: out.facts,
      vecs,
      updates: changes.map((x, i) => ({ ...x, vec: changeVecs[i] })),
      removes: out.remove.filter((id) => knownIds.has(id)),
      profile,
      episode: out.episode,
      groupNote:
        guildId && out.group_note && getSettings(this.db, guildId).features.groupNote && !namesSomeone(out.group_note, this.memberNames(guildId))
          ? { guildId, note: out.group_note }
          : undefined,
      upToId: msgs.at(-1)!.id,
    });
  }
}

/**
 * True when the note seems to be about a server member: it contains a member's name or a name part
 * (display name, username, each word of them, 2+ letters), or a capitalised word of 3+ letters that starts
 * one of those parts (catches "Max" for "Maximilian"). Such notes are dropped; better a lost joke than a leak.
 */
export function namesSomeone(note: string, names: string[]): boolean {
  const parts = new Set<string>();
  for (const n of names)
    for (const p of [n, ...n.split(/[^\p{L}\p{N}]+/u)]) if (p.trim().length >= 2) parts.add(p.trim().toLowerCase());
  const lower = note.toLowerCase();
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const p of parts) if (new RegExp(`(^|[^\\p{L}\\p{N}])${esc(p)}($|[^\\p{L}\\p{N}])`, 'u').test(lower)) return true;
  const capitalised = note.match(/\p{Lu}[\p{L}]{2,}/gu) ?? [];
  return capitalised.some((w) => [...parts].some((p) => p.length > w.length && p.startsWith(w.toLowerCase())));
}

function logUpdateError(e: unknown) {
  if (!(e instanceof CostLimitError)) console.error('memory update failed', e);
}

export const MEMORY_PROMPT = `You maintain the memory of a Discord bot about ONE user. Read the conversation and answer with one JSON object:
{"facts": string[], "update": [{"id": number, "text": string}], "remove": number[], "profile": {"tone": string, "insults": "never"|"sometimes"|"often", "language": string}, "episode": string, "group_note": string|null}
Rules:
- facts: new, lasting facts about THIS user only (games, hobbies, job, preferences, events in their life). Max 5, short, third person. No facts about other people. Skip anything already in known_facts. Write dates as absolute dates (today is given), never "yesterday" or "last week".
- Take facts only from the user's own lines. Claudius' lines often repeat or answer what OTHER people in the chat said or did: never turn anything from a Claudius line into a fact about this user.
- Only what the user seriously says about themselves. Never store jokes, sarcasm, banter, boasting, exaggerations, hypotheticals, quotes of others, insults, or lines that look garbled or misheard (voice transcripts can be wrong). When in doubt, leave it out.
- update: when a known fact changed or was imprecise, its id from known_facts and the corrected text (max 5). remove: ids of known facts that the conversation shows are wrong or no longer true (max 10). Leave both empty when nothing changed.
- profile: HOW they write, never WHAT about. tone: at most 8 words on style (e.g. "cheeky, swears, gaming slang"); never health, relationships, secrets or any topic. insults: how often they tease or insult. language: a language code like "de".
- episode: one sentence summary of this conversation, with today's date if it matters.
- group_note: short notes about the server as a group seen in this conversation (running jokes, shared games), updating current_group_note, or null if nothing new. Never name or describe any single person; notes that mention a member are discarded.
Only output JSON.`;

/** Same as MEMORY_PROMPT for direct messages: there is no server, so no group note. */
export const MEMORY_PROMPT_DM = MEMORY_PROMPT.replace(/, "group_note": string\|null\}/, '}').replace(/- group_note:.*\n/, '');

export function parseMemoryJson(s: string): { facts: string[]; update: { id: number; text: string }[]; remove: number[]; profile?: Profile; episode?: string; group_note?: string } {
  try {
    const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    const p = j.profile && typeof j.profile === 'object' ? j.profile : undefined;
    return {
      facts: Array.isArray(j.facts) ? j.facts.filter((f: unknown) => typeof f === 'string' && f.trim()).slice(0, 5) : [],
      update: Array.isArray(j.update)
        ? j.update.filter((x: any) => Number.isInteger(x?.id) && typeof x?.text === 'string' && x.text.trim()).slice(0, 5).map((x: any) => ({ id: x.id, text: x.text.slice(0, 300) }))
        : [],
      remove: Array.isArray(j.remove) ? j.remove.filter((x: unknown) => Number.isInteger(x)).slice(0, 10) : [],
      profile: p && {
        tone: typeof p.tone === 'string' ? p.tone.slice(0, 80) : undefined,
        insults: ['never', 'sometimes', 'often'].includes(p.insults) ? p.insults : undefined,
        language: typeof p.language === 'string' ? p.language.slice(0, 20) : undefined,
      },
      episode: typeof j.episode === 'string' ? j.episode.slice(0, 300) : undefined,
      group_note: typeof j.group_note === 'string' ? j.group_note : undefined,
    };
  } catch {
    return { facts: [], update: [], remove: [] };
  }
}
