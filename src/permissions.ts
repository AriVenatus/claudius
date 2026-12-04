import type { GuildSettings } from './settings.js';

export interface MemberInfo {
  userId: string;
  roleIds: string[];
  manageGuild: boolean;
}

/** Owner (OWNER_ID), the configured admin role, or anyone with "Manage Server". */
export function isAdmin(m: MemberInfo, s: GuildSettings, ownerId: string | undefined): boolean {
  if (ownerId && m.userId === ownerId) return true;
  if (m.manageGuild) return true;
  return !!s.permissions.adminRoleId && m.roleIds.includes(s.permissions.adminRoleId);
}

/**
 * Viewing or deleting a user's data: always yourself; the bot owner anyone; a server admin only members of
 * their own server (memory is global, so an admin elsewhere must not reach it).
 */
export function canManageUser(m: MemberInfo, targetId: string, s: GuildSettings, ownerId: string | undefined, targetIsMember: boolean): boolean {
  if (m.userId === targetId) return true;
  if (ownerId && m.userId === ownerId) return true;
  return targetIsMember && isAdmin(m, s, ownerId);
}

/** Whether Claudius may answer chat messages here. Admin commands work regardless. */
export function chatAllowed(s: GuildSettings, channelId: string, now = Date.now()): 'ok' | 'muted' | 'channel' {
  if (s.mutedUntil > now) return 'muted';
  if (s.permissions.allowedChannels.length && !s.permissions.allowedChannels.includes(channelId)) return 'channel';
  return 'ok';
}
