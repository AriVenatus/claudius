import { readFileSync } from 'node:fs';
import { getMeta, setMeta, type DB } from './db/index.js';

const defaults = JSON.parse(readFileSync(new URL('../config/defaults.json', import.meta.url), 'utf8'));

export type FeatureKey =
  | 'search' | 'youtube' | 'timers' | 'roastme' | 'quiz' | 'poll' | 'dice' | 'summary' | 'dailyQuestion' | 'groupNote' | 'voice' | 'messageUser' | 'gifs' | 'voiceMod' | 'autoMute' | 'autoKick';

export interface GuildSettings {
  language: 'de' | 'en';
  timezone: string;
  ai: { chatModel: string; gateModel: string; profileModel: string };
  persona: string | null;
  voice: { mode: 'wake' | 'always'; interjectLevel: 'low' | 'normal' | 'high'; bargeIn: boolean; voiceDe: string; voiceEn: string; announce: boolean };
  /** Groq Whisper model for voice; shown under Voice in /settings. */
  sttModel: string;
  features: Record<FeatureKey, boolean>;
  dailyQuestion: { channelId: string | null; time: string };
  limits: { dailyCostUsd: number };
  permissions: { adminRoleId: string | null; modRoleId: string | null; allowedChannels: string[]; messageChannelId: string | null };
  mutedUntil: number;
}

export const DEFAULTS: GuildSettings = defaults;

function merge(base: any, over: any): any {
  if (over === undefined) return structuredClone(base);
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return over;
  const out: any = {};
  for (const k of Object.keys(base)) out[k] = merge(base[k], over?.[k]);
  return out;
}

// DMs have no guild; they use the 'dm' pseudo-guild so settings still resolve.
export function getSettings(db: DB, guildId: string | null): GuildSettings {
  const row = db.prepare('SELECT data FROM guild_settings WHERE guild_id = ?').get(guildId ?? 'dm') as
    | { data: string }
    | undefined;
  return merge(DEFAULTS, row ? JSON.parse(row.data) : undefined);
}

/** Set one value by dotted path, e.g. "features.quiz". Rejects unknown paths and wrong types. */
export function setSetting(db: DB, guildId: string | null, path: string, value: unknown): GuildSettings {
  const s = getSettings(db, guildId);
  const keys = path.split('.');
  let def: any = DEFAULTS;
  let obj: any = s;
  for (const k of keys.slice(0, -1)) {
    if (typeof def?.[k] !== 'object' || def[k] === null) throw new Error(`unknown setting: ${path}`);
    def = def[k];
    obj = obj[k];
  }
  const last = keys.at(-1)!;
  if (!(last in def)) throw new Error(`unknown setting: ${path}`);
  const expected = def[last] === null ? null : Array.isArray(def[last]) ? 'array' : typeof def[last];
  const got = value === null ? null : Array.isArray(value) ? 'array' : typeof value;
  // null defaults (persona, adminRoleId, channelId) accept a string or null
  if (expected === null ? got !== null && got !== 'string' : got !== expected)
    throw new Error(`bad type for ${path}: ${got}, expected ${expected}`);
  obj[last] = value;
  db.prepare('INSERT INTO guild_settings(guild_id, data) VALUES(?, ?) ON CONFLICT(guild_id) DO UPDATE SET data = excluded.data')
    .run(guildId ?? 'dm', JSON.stringify(s));
  return s;
}

/** DMs belong to no server, so this is one global switch, owner only. */
export const dmEnabled = (db: DB) => getMeta(db, 'dm_disabled') !== '1';
export const setDmEnabled = (db: DB, on: boolean) => setMeta(db, 'dm_disabled', on ? '0' : '1');
