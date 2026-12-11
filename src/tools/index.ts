import type { ToolDef } from '../llm/types.js';
import type { GuildSettings } from '../settings.js';
import type { Messenger } from './messenger.js';
import type { VoiceMod } from './moderation.js';
import { formatMs, parseWhen, type Timers } from './timers.js';
import { giphySearch, tavilySearch, youtubeSearch, type VideoResult } from './web.js';

export interface ToolCtx {
  userId: string;
  guildId: string | null;
  channelId: string;
  settings: GuildSettings;
  timers: Timers;
  keys: { tavily?: string; youtube?: string; giphy?: string };
  /** Videos found during this turn; the bot posts them as embeds after the reply. */
  videos: VideoResult[];
  /** GIF links chosen during this turn; posted after the reply. */
  gifs: string[];
  /** Reacts to the message being answered (text chat only). */
  react?: (emoji: string) => Promise<string>;
  /** Set when a reaction already confirmed what was asked (a voice join); a short reply is then dropped. */
  confirmedByReaction?: boolean;
  fetch?: typeof fetch;
  now?: number;
  /** Joining and leaving voice channels; only present when the turn came from a server text channel. */
  voice?: VoiceControl;
  /** Pinging a server member on request; only present on servers. */
  messenger?: Messenger;
  /** Muting, moving and kicking in voice; only present on servers. */
  mod?: VoiceMod;
}

export interface VoiceControl {
  /** channel: a voice channel name, or null for the asker's own channel. Returns what happened, for the model. */
  join(channel: string | null): Promise<string>;
  leave(): Promise<string>;
}

interface Tool extends ToolDef {
  /** The feature switch that offers this tool; none = always offered. */
  feature?: keyof GuildSettings['features'];
  run(args: any, ctx: ToolCtx): Promise<string>;
}

const str = (description: string) => ({ type: 'string', description });
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });

export const TOOLS: Tool[] = [
  {
    name: 'web_search',
    feature: 'search',
    description: 'Search the web for current information. Returns titles, urls and snippets.',
    parameters: obj({ query: str('search query') }, ['query']),
    async run({ query }, ctx) {
      if (!ctx.keys.tavily) return 'Web search is not configured (TAVILY_API_KEY missing).';
      const r = await tavilySearch(ctx.keys.tavily, String(query), ctx.fetch);
      return r.length ? r.map((x) => `- ${x.title} (${x.url}): ${x.snippet}`).join('\n') : 'No results.';
    },
  },
  {
    name: 'youtube_search',
    feature: 'youtube',
    description: 'Find YouTube videos. The links are posted to the chat automatically; just mention that you posted them.',
    parameters: obj({ query: str('what to search for'), count: { type: 'integer', minimum: 1, maximum: 5 } }, ['query']),
    async run({ query, count }, ctx) {
      if (!ctx.keys.youtube) return 'YouTube search is not configured (YOUTUBE_API_KEY missing).';
      const r = await youtubeSearch(ctx.keys.youtube, String(query), Math.min(Math.max(Number(count) || 3, 1), 5), ctx.fetch);
      ctx.videos.push(...r);
      return r.length ? `Posted ${r.length} video link(s) to the chat: ${r.map((v) => v.title).join(' | ')}` : 'No videos found.';
    },
  },
  {
    name: 'set_timer',
    feature: 'timers',
    description: 'Start a countdown timer. The user gets pinged when it ends.',
    parameters: obj({ duration: str('e.g. "5m", "1h30m", "90s"'), name: str('short label') }, ['duration']),
    async run({ duration, name }, ctx) {
      const at = parseWhen(String(duration), ctx.settings.timezone, ctx.now);
      if (!at) return `Could not parse duration "${duration}".`;
      const t = ctx.timers.create('timer', ctx.userId, ctx.guildId, ctx.channelId, String(name || 'Timer'), at, ctx.now);
      return `Timer "${t.name}" set, ends in ${formatMs(at - (ctx.now ?? Date.now()))}.`;
    },
  },
  {
    name: 'set_reminder',
    feature: 'timers',
    description: 'Remind the user of something later. "when" is a duration ("2h") or local time "HH:MM" or "YYYY-MM-DD HH:MM".',
    parameters: obj({ when: str('when to remind'), text: str('what to remind about') }, ['when', 'text']),
    async run({ when, text }, ctx) {
      const at = parseWhen(String(when), ctx.settings.timezone, ctx.now);
      if (!at) return `Could not parse time "${when}".`;
      ctx.timers.create('reminder', ctx.userId, ctx.guildId, ctx.channelId, String(text), at, ctx.now);
      return `Reminder set for ${new Date(at).toLocaleString('sv-SE', { timeZone: ctx.settings.timezone })}.`;
    },
  },
  {
    name: 'list_timers',
    feature: 'timers',
    description: "List the user's running timers and reminders.",
    parameters: obj({}, []),
    async run(_, ctx) {
      const now = ctx.now ?? Date.now();
      const l = ctx.timers.list(ctx.userId).filter((t) => t.kind !== 'stopwatch');
      return l.length ? l.map((t) => `#${t.id} ${t.kind} "${t.name}" in ${formatMs(t.fires_at! - now)}`).join('\n') : 'No timers running.';
    },
  },
  {
    name: 'cancel_timer',
    feature: 'timers',
    description: 'Cancel a timer or reminder by its name or #id.',
    parameters: obj({ name: str('timer name or id') }, ['name']),
    async run({ name }, ctx) {
      const n = ctx.timers.cancel(ctx.userId, String(name).replace(/^#/, ''));
      return n ? `Cancelled ${n}.` : 'No such timer.';
    },
  },
  {
    name: 'stopwatch',
    feature: 'timers',
    description: 'Start, stop or check the user\'s stopwatch.',
    parameters: obj({ action: { type: 'string', enum: ['start', 'stop', 'status'] } }, ['action']),
    async run({ action }, ctx) {
      const now = ctx.now ?? Date.now();
      if (action === 'start')
        return ctx.timers.stopwatchStart(ctx.userId, ctx.guildId, ctx.channelId, now) === 'started' ? 'Stopwatch started.' : 'Stopwatch is already running.';
      if (action === 'stop') {
        const ms = ctx.timers.stopwatchStop(ctx.userId, now);
        return ms === null ? 'No stopwatch running.' : `Stopped at ${formatMs(ms)}.`;
      }
      const sw = ctx.timers.stopwatch(ctx.userId);
      return sw ? `Running: ${formatMs(now - sw.started_at)}.` : 'No stopwatch running.';
    },
  },
  {
    name: 'roll_dice',
    feature: 'dice',
    description: 'Roll dice, flip a coin, or pick randomly from options.',
    parameters: obj(
      { kind: { type: 'string', enum: ['dice', 'coin', 'pick'] }, sides: { type: 'integer' }, count: { type: 'integer' }, options: { type: 'array', items: { type: 'string' } } },
      ['kind'],
    ),
    async run(a) {
      return randomTool(a);
    },
  },
  {
    name: 'send_gif',
    feature: 'gifs',
    description: 'Post a GIF that fits the current situation after your reply, whenever the moment is funny: a reaction, a joke, a fail, a roast, a celebration. Not for plain questions or serious moments. Search in English, describe the reaction or scene, e.g. "slow clap", "this is fine fire".',
    parameters: obj({ query: str('what the GIF should show, e.g. "facepalm", "mic drop"') }, ['query']),
    async run({ query }, ctx) {
      if (!ctx.keys.giphy) return 'GIFs are not configured (GIPHY_API_KEY missing).';
      const found = await giphySearch(ctx.keys.giphy, String(query), ctx.settings.language, ctx.fetch);
      if (!found.length) return 'No GIF found.';
      ctx.gifs.push(found[Math.floor(Math.random() * Math.min(found.length, 5))]);
      return 'GIF will be posted after your reply.';
    },
  },
  {
    name: 'react',
    description: "React to the user's message with one emoji (unicode, or a server emoji like <:name:id>). Usually still write a reply too; leave the reply empty only when the reaction says everything.",
    parameters: obj({ emoji: str('one emoji') }, ['emoji']),
    async run({ emoji }, ctx) {
      if (!ctx.react) return 'Reactions only work on text messages.';
      return ctx.react(String(emoji));
    },
  },
  {
    name: 'message_user',
    feature: 'messageUser',
    description: 'Post a short message that pings one server member, when someone asks you to tell or write something to a person ("schreib Ben, dass er online kommen soll"). Write the message as the content to deliver, addressed to that person; do not say who asked.',
    parameters: obj({ user: str('the name of the member to ping'), text: str('the message for them, short'), channel: str('a text channel name, only if the request names one') }, ['user', 'text']),
    async run({ user, text, channel }, ctx) {
      if (!ctx.messenger) return 'Messaging members only works on a server.';
      return ctx.messenger.send(String(user), String(text), channel ? String(channel) : undefined);
    },
  },
  {
    name: 'join_voice',
    feature: 'voice',
    description: 'Join a voice channel to talk there. Use when someone asks you to come to their voice channel or to go to a named one.',
    parameters: obj({ channel: str('voice channel name; leave empty for the channel the asker is in') }, []),
    async run({ channel }, ctx) {
      if (!ctx.voice) return 'Voice is not available here (only on servers).';
      const result = await ctx.voice.join(channel ? String(channel) : null);
      // a joined channel is confirmed by a 🎙️ reaction and the announcement in the voice chat, not by a chat reply
      if (result.startsWith('Joined') && ctx.react) {
        await ctx.react('🎙️').catch(() => {});
        ctx.confirmedByReaction = true;
        return `${result} A 🎙️ reaction already confirms it. Reply with nothing, unless the user also asked something else.`;
      }
      return result;
    },
  },
  {
    name: 'leave_voice',
    // no feature gate: switching voice off must never take away the way out
    description: 'Leave the voice channel you are in.',
    parameters: obj({}, []),
    async run(_args, ctx) {
      if (!ctx.voice) return 'Voice is not available here (only on servers).';
      return ctx.voice.leave();
    },
  },
  {
    name: 'moderate_voice',
    feature: 'voiceMod',
    description: 'Carry out a moderator\'s order: server-mute, unmute, move to another voice channel, or disconnect a member from voice. Only members with the moderator role may order this; the tool checks. For your own decisions use mute_member, unmute_member or kick_member.',
    parameters: obj({ action: { type: 'string', enum: ['mute', 'unmute', 'move', 'kick'] }, user: str('the member, as named by the asker'), channel: str('target voice channel name, only for move') }, ['action', 'user']),
    async run({ action, user, channel }, ctx) {
      if (!ctx.mod) return 'Voice moderation only works on a server.';
      if (!['mute', 'unmute', 'move', 'kick'].includes(action)) return 'Unknown action.';
      return ctx.mod.order(action, String(user), channel ? String(channel) : undefined);
    },
  },
  {
    name: 'mute_member',
    feature: 'autoMute',
    description: `Server-mute someone in voice, on your own judgment: when someone insults, harasses or spams, or when people in the chat talk you into it and you find it fair or funny. Pick the length yourself (1-60 minutes). Use this or kick_member for one person, not both. Banter that fits how someone usually talks is no reason.`,
    parameters: obj({ user: str('the member, by name'), minutes: { type: 'number', description: 'mute length in minutes, 1-60' }, reason: str('short reason, shown in the chat') }, ['user', 'minutes', 'reason']),
    async run({ user, minutes, reason }, ctx) {
      return ctx.mod ? ctx.mod.punish('mute', String(user), String(reason ?? ''), Number(minutes)) : 'Only works on a server.';
    },
  },
  {
    name: 'unmute_member',
    feature: 'autoMute',
    description: 'Lift a mute early, on your own judgment: for example when the muted person apologises and you accept it, or when you changed your mind.',
    parameters: obj({ user: str('the member, by name') }, ['user']),
    async run({ user }, ctx) {
      return ctx.mod ? ctx.mod.pardon(String(user)) : 'Only works on a server.';
    },
  },
  {
    name: 'kick_member',
    feature: 'autoKick',
    description: `Disconnect someone from the voice channel, on your own judgment: for serious or persistent abuse, or when people talk you into it and you find it fair. Use this or mute_member for one person, not both.`,
    parameters: obj({ user: str('the member, by name'), reason: str('short reason, shown in the chat') }, ['user', 'reason']),
    async run({ user, reason }, ctx) {
      return ctx.mod ? ctx.mod.punish('kick', String(user), String(reason ?? '')) : 'Only works on a server.';
    },
  },
];

export function randomTool(a: { kind: string; sides?: number; count?: number; options?: string[] }, rnd = Math.random, sumWord = 'sum'): string {
  if (a.kind === 'coin') return rnd() < 0.5 ? 'heads/Kopf' : 'tails/Zahl';
  if (a.kind === 'pick') {
    const o = (a.options ?? []).filter(Boolean);
    return o.length ? o[Math.floor(rnd() * o.length)] : 'No options given.';
  }
  const sides = Math.min(Math.max(Math.floor(a.sides ?? 6), 2), 1000);
  const count = Math.min(Math.max(Math.floor(a.count ?? 1), 1), 20);
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(rnd() * sides));
  return `${rolls.join(', ')}${count > 1 ? ` (${sumWord} ${rolls.reduce((x, y) => x + y, 0)})` : ''}`;
}

export function enabledTools(s: GuildSettings): Tool[] {
  return TOOLS.filter((t) => !t.feature || s.features[t.feature]);
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolCtx): Promise<string> {
  const tool = enabledTools(ctx.settings).find((t) => t.name === name);
  if (!tool) return `Tool ${name} is not available.`;
  try {
    return await tool.run(args, ctx);
  } catch (e) {
    return `Tool error: ${(e as Error).message}`;
  }
}
