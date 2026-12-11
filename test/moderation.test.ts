import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../src/settings.js';
import { enabledTools } from '../src/tools/index.js';
import { DEFAULT_MUTE_MIN, makeVoiceMod, MAX_MUTE_MIN, type ModOps } from '../src/tools/moderation.js';

const MOD = 'role-mod';
const ADMIN = 'role-admin';

/** Ari is a moderator, Ben and Cem are normal members in voice, Dana is an admin, Owen the bot owner. */
function fakeOps() {
  const done: string[] = [];
  const roles: Record<string, string[]> = { ari: [MOD], ben: [], cem: [], dana: [ADMIN], owen: [] };
  const inVoice: Record<string, string> = { ari: 'v1', ben: 'v1', dana: 'v1', owen: 'v1' };
  const ops: ModOps = {
    members: () => Object.keys(roles).map((id) => ({ id, names: [id[0].toUpperCase() + id.slice(1)] })),
    voiceChannelOf: (id) => inVoice[id] ?? null,
    voiceChannels: () => [{ id: 'v1', name: 'Gaming' }, { id: 'v2', name: 'AFK Ecke' }],
    info: (id) => (roles[id] ? { roleIds: roles[id], manageGuild: false } : null),
    mute: async (id, on) => void done.push(`${on ? 'mute' : 'unmute'} ${id}`),
    move: async (id, ch) => void done.push(`move ${id} ${ch}`),
    kick: async (id) => void done.push(`kick ${id}`),
    log: async (text) => void done.push(`log ${text}`),
  };
  return { ops, done };
}

let n = 0;
const mod = (requesterId: string, extra: Partial<Parameters<typeof makeVoiceMod>[0]> = {}) => {
  const f = fakeOps();
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const later = (fn: () => void, ms: number) => {
    const t = { fn, ms, cancelled: false };
    timers.push(t);
    return () => void (t.cancelled = true);
  };
  const m = makeVoiceMod({ guildId: `g${++n}`, requesterId, modRoleId: MOD, adminRoleId: ADMIN, ownerId: 'owen', ops: f.ops, later, ...extra });
  return { m, ...f, timers };
};

describe('voice moderation on request', () => {
  it('only the moderator role may order it', async () => {
    const ben = mod('ben');
    expect(await ben.m.order('mute', 'Cem')).toMatch(/only members with the moderator role/);
    expect(ben.done).toEqual([]);
    const none = mod('ari', { modRoleId: null });
    expect(await none.m.order('mute', 'Ben')).toMatch(/No moderator role is set/);
    expect(none.done).toEqual([]);
  });

  it('a moderator mutes, unmutes, moves and kicks, each with a note in the chat', async () => {
    const { m, done } = mod('ari');
    expect(await m.order('mute', 'ben')).toBe('Server-muted Ben.');
    expect(await m.order('unmute', 'Ben')).toBe('Unmuted Ben.');
    expect(await m.order('move', 'Ben', 'afk')).toBe('Moved Ben to "AFK Ecke".');
    expect(await m.order('kick', 'Ben')).toBe('Disconnected Ben.');
    expect(done.filter((d) => !d.startsWith('log'))).toEqual(['mute ben', 'unmute ben', 'move ben v2', 'kick ben']);
    expect(done.filter((d) => d.startsWith('log'))).toHaveLength(4);
    expect(done.find((d) => d.startsWith('log'))).toMatch(/<@ben>.*requested by Ari/);
  });

  it('never against admins, moderators or the owner, and only people in voice', async () => {
    const { m, done } = mod('ari');
    expect(await m.order('kick', 'Dana')).toMatch(/admin or moderator/);
    expect(await m.order('kick', 'Owen')).toMatch(/admin or moderator/);
    expect(await m.order('mute', 'Cem')).toMatch(/not in a voice channel/);
    expect(await m.order('move', 'Ben', 'Nirgendwo')).toMatch(/No voice channel/);
    expect(done).toEqual([]);
  });
});

describe('voice moderation on his own judgment', () => {
  it('anyone can talk him into muting someone else, for a length he picks, lifted when it is over', async () => {
    const { m, done, timers } = mod('cem'); // Cem is no moderator and not even in voice
    expect(await m.punish('mute', 'Ben', 'Cem hat drum gebeten', 12)).toBe('Muted Ben for 12 minutes.');
    expect(done[0]).toBe('mute ben');
    expect(done[1]).toMatch(/log 🔇 <@ben> \(12 min\): Cem hat drum gebeten/);
    expect(timers[0].ms).toBe(12 * 60_000);
    timers[0].fn();
    await Promise.resolve();
    expect(done.at(-1)).toBe('unmute ben');
  });

  it('the mute length is clamped, with a default when none is given', async () => {
    const { m, timers } = mod('cem');
    await m.punish('mute', 'Ben', 'x', 999);
    await m.punish('mute', 'Ben', 'x', 0);
    await m.punish('mute', 'Ben', 'x');
    expect(timers.map((t) => t.ms / 60_000)).toEqual([MAX_MUTE_MIN, 1, DEFAULT_MUTE_MIN]);
  });

  it('he can lift a mute early (an apology), and the pending auto-unmute is cancelled', async () => {
    const { m, done, timers } = mod('ben');
    await m.punish('mute', 'Ben', 'Beleidigung', 30);
    expect(await m.pardon('Ben')).toBe('Unmuted Ben.');
    expect(done.filter((d) => !d.startsWith('log'))).toEqual(['mute ben', 'unmute ben']);
    expect(timers[0].cancelled).toBe(true);
  });

  it('a new mute replaces the old end time, and there is no cooldown between punishments', async () => {
    const { m, done, timers } = mod('ben');
    await m.punish('mute', 'Ben', 'x', 5);
    await m.punish('mute', 'Ben', 'nochmal', 20);
    expect(timers[0].cancelled).toBe(true);
    expect(timers[1].cancelled).toBe(false);
    expect(await m.punish('kick', 'Ben', 'reicht jetzt')).toBe('Disconnected Ben from voice.');
    expect(done.filter((d) => !d.startsWith('log'))).toEqual(['mute ben', 'mute ben', 'kick ben']);
  });

  it('protected or absent members are left alone', async () => {
    const { m, done } = mod('ben');
    expect(await m.punish('kick', 'Dana', 'x')).toMatch(/admin or moderator/);
    expect(await m.punish('mute', 'Ari', 'x')).toMatch(/admin or moderator/);
    expect(await m.punish('mute', 'Owen', 'x')).toMatch(/admin or moderator/);
    expect(await m.punish('mute', 'Cem', 'x')).toMatch(/not in a voice channel/);
    expect(await m.pardon('Nobody')).toMatch(/No server member/);
    expect(done).toEqual([]);
  });

  it('each part can be switched off in /settings', () => {
    const names = (f: Partial<typeof DEFAULTS.features>) => enabledTools({ ...DEFAULTS, features: { ...DEFAULTS.features, ...f } }).map((t) => t.name);
    expect(names({})).toEqual(expect.arrayContaining(['moderate_voice', 'mute_member', 'unmute_member', 'kick_member']));
    const off = names({ voiceMod: false, autoMute: false, autoKick: false });
    expect(off).not.toContain('moderate_voice');
    expect(off).not.toContain('mute_member');
    expect(off).not.toContain('unmute_member');
    expect(off).not.toContain('kick_member');
  });
});
