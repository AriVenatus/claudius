import { findMember, norm, type MemberRef } from './messenger.js';

/** What moderation needs from Discord; the real one lives in voice/discord.ts, tests pass a fake. */
export interface ModOps {
  members(): MemberRef[];
  voiceChannelOf(userId: string): string | null;
  voiceChannels(): { id: string; name: string }[];
  /** Role ids and "Manage Server"; null when the user is not a member. */
  info(userId: string): { roleIds: string[]; manageGuild: boolean } | null;
  mute(userId: string, on: boolean, reason: string): Promise<void>;
  move(userId: string, channelId: string, reason: string): Promise<void>;
  kick(userId: string, reason: string): Promise<void>;
  /** Posts a moderation note into the channel the turn came from. */
  log(text: string): Promise<void>;
}

export interface VoiceMod {
  /** On request: only askers with the moderator role. user: a name as spoken or typed; channel: for move. */
  order(action: 'mute' | 'unmute' | 'move' | 'kick', user: string, channel?: string): Promise<string>;
  /** On Claudius' own judgment (anyone may talk him into it). minutes: mute length, clamped to 1-60. */
  punish(action: 'mute' | 'kick', user: string, reason: string, minutes?: number): Promise<string>;
  /** Lifts a mute early, e.g. after an apology. */
  pardon(user: string): Promise<string>;
}

export const DEFAULT_MUTE_MIN = 5;
export const MAX_MUTE_MIN = 60;
const unmuteTimers = new Map<string, () => void>(); // guild:user -> cancels the pending auto-unmute, RAM only

const ICON = { mute: '🔇', unmute: '🔊', move: '➡️', kick: '👢' } as const;

export function makeVoiceMod(o: {
  guildId: string;
  requesterId: string;
  modRoleId: string | null;
  adminRoleId: string | null;
  ownerId?: string;
  ops: ModOps;
  /** shortcut: the auto-unmute timer lives in RAM, a restart during a mute leaves it on; upgrade to Timers if that bites. Returns a cancel. */
  later?: (fn: () => void, ms: number) => () => void;
}): VoiceMod {
  const { ops } = o;
  const hasMod = (id: string) => !!o.modRoleId && !!ops.info(id)?.roleIds.includes(o.modRoleId);
  // the owner, admins and moderators are never muted, moved or kicked by Claudius
  const isProtected = (id: string) => {
    const m = ops.info(id);
    return id === o.ownerId || !!m?.manageGuild || (!!o.adminRoleId && !!m?.roleIds.includes(o.adminRoleId)) || hasMod(id);
  };
  const nameOf = (id: string) => ops.members().find((m) => m.id === id)?.names[0] ?? 'someone';
  const key = (id: string) => `${o.guildId}:${id}`;
  const clearTimer = (id: string) => {
    unmuteTimers.get(key(id))?.();
    unmuteTimers.delete(key(id));
  };
  /** A member by name who is in voice, or the reason why not. */
  const target = (user: string): MemberRef | string => {
    const hit = findMember(ops.members(), user);
    if (!hit) return `No server member called "${user}".`;
    if (Array.isArray(hit)) return `Several members match "${user}": ${hit.map((m) => m.names[0]).join(', ')}. Ask which one.`;
    if (isProtected(hit.id)) return `${hit.names[0]} is an admin or moderator; Claudius does not do that to them.`;
    if (!ops.voiceChannelOf(hit.id)) return `${hit.names[0]} is not in a voice channel.`;
    return hit;
  };

  return {
    async order(action, user, channel) {
      if (!o.modRoleId) return 'No moderator role is set on this server (/settings, Permissions), so nobody can ask for this.';
      if (!hasMod(o.requesterId)) return 'Not allowed: only members with the moderator role may ask for this.';
      const hit = target(user);
      if (typeof hit === 'string') return hit;
      const reason = `requested by ${nameOf(o.requesterId)}`;
      if (action === 'move') {
        const q = norm(channel ?? '');
        const list = ops.voiceChannels();
        const target = list.find((c) => norm(c.name) === q) ?? (q.length >= 3 ? list.find((c) => norm(c.name).includes(q)) : undefined);
        if (!target) return channel ? `No voice channel called "${channel}".` : 'Which voice channel? Ask for the name.';
        await ops.move(hit.id, target.id, reason);
        await ops.log(`${ICON.move} <@${hit.id}> → <#${target.id}> (${reason})`);
        return `Moved ${hit.names[0]} to "${target.name}".`;
      }
      if (action === 'kick') await ops.kick(hit.id, reason);
      else await ops.mute(hit.id, action === 'mute', reason);
      if (action !== 'kick') clearTimer(hit.id); // a moderator's mute stays until lifted
      await ops.log(`${ICON[action]} <@${hit.id}> (${reason})`);
      return `${action === 'kick' ? 'Disconnected' : action === 'mute' ? 'Server-muted' : 'Unmuted'} ${hit.names[0]}.`;
    },

    async punish(action, user, reason, minutes) {
      const hit = target(user);
      if (typeof hit === 'string') return hit;
      const why = reason.trim().slice(0, 200) || 'no reason given';
      if (action === 'kick') {
        await ops.kick(hit.id, `Claudius: ${why}`);
        await ops.log(`${ICON.kick} <@${hit.id}>: ${why}`);
        console.log(`moderation: kick ${hit.id} in guild ${o.guildId}`);
        return `Disconnected ${hit.names[0]} from voice.`;
      }
      const min = Math.min(Math.max(Math.round(Number.isFinite(minutes) ? minutes! : DEFAULT_MUTE_MIN), 1), MAX_MUTE_MIN);
      await ops.mute(hit.id, true, `Claudius: ${why}`);
      clearTimer(hit.id); // a new mute replaces the old end time
      const id = hit.id;
      const later = o.later ?? ((fn, ms) => ((t) => () => clearTimeout(t))(setTimeout(fn, ms).unref()));
      unmuteTimers.set(key(id), later(() => {
        unmuteTimers.delete(key(id));
        void ops.mute(id, false, 'Claudius: mute time over').catch(() => {});
      }, min * 60_000));
      await ops.log(`${ICON.mute} <@${id}> (${min} min): ${why}`);
      console.log(`moderation: mute ${id} for ${min} min in guild ${o.guildId}`);
      return `Muted ${hit.names[0]} for ${min} minutes.`;
    },

    async pardon(user) {
      const hit = target(user);
      if (typeof hit === 'string') return hit;
      await ops.mute(hit.id, false, 'Claudius: lifted early');
      clearTimer(hit.id);
      await ops.log(`${ICON.unmute} <@${hit.id}>`);
      return `Unmuted ${hit.names[0]}.`;
    },
  };
}
