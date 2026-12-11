import { t } from '../i18n.js';
import { getSettings } from '../settings.js';
import { makeMessenger, type ChannelRef, type MemberRef } from '../tools/messenger.js';
import { makeVoiceMod, type ModOps } from '../tools/moderation.js';
import type { VideoResult } from '../tools/web.js';
import { VoiceSession, type VoiceEnv, type VoiceIO } from './session.js';

/** Leaves after this long with no human in the channel. */
export const ALONE_MS = 2 * 60_000;

export interface VoiceChannelInfo {
  id: string;
  name: string;
  /** The asker may see and join it (we never move someone's bot into a channel they cannot enter). */
  askerCanJoin: boolean;
  /** The bot has Connect and Speak there and it is not full. */
  botCanJoin: boolean;
}

/** What the manager needs from a Discord server; the real one is in discord.ts, tests pass a fake. */
export interface GuildPort {
  id: string;
  voiceChannels(askerId: string): VoiceChannelInfo[];
  /** The voice channel a member is in right now, if any. */
  voiceChannelOf(userId: string): string | null;
  /** Humans (not bots) in a voice channel. */
  humansIn(channelId: string): number;
  /** Connects and wires audio to the session; returns the audio side. */
  connect(channelId: string, session: () => VoiceSession | undefined): Promise<VoiceIO & { destroy(): void }>;
  /** mentionUserId: the one user this message may ping; everything else is never pinged. */
  send(channelId: string, text: string | null, videos: VideoResult[], mentionUserId?: string): Promise<void>;
  /** Human members with the names people call them by. */
  members(): MemberRef[];
  /** Text channels a member can see and Claudius can write in. */
  textChannels(userId: string): ChannelRef[];
  /** Mute, move and kick members; absent in fakes that do not test it. */
  modOps?(logChannelId: string): ModOps;
}

export type JoinResult = { ok: true; channel: string } | { ok: false; reason: 'no_keys' | 'not_in_voice' | 'not_found' | 'no_access' | 'not_joinable' | 'feature_off' };

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/** A channel id (from the slash option), else "Gaming", "gaming-lounge", "🎮 Gaming": exact name first, then a name containing it. */
export function pickChannel(channels: VoiceChannelInfo[], query: string): VoiceChannelInfo | null {
  const byId = channels.find((c) => c.id === query);
  if (byId) return byId;
  const q = norm(query.replace(/^(kanal|channel|voice)\s+/i, ''));
  if (!q) return null;
  // a partial match needs 3 letters, so "a" does not pick the first channel with an a in it
  return channels.find((c) => norm(c.name) === q) ?? (q.length >= 3 ? channels.find((c) => norm(c.name).includes(q)) : undefined) ?? null;
}

interface Live {
  session: VoiceSession;
  io: VoiceIO & { destroy(): void };
  port: GuildPort;
  aloneSince: number | null;
}

export class VoiceManager {
  private live = new Map<string, Live>();
  /** Joins still connecting, so two /join at once share one connection and one session. */
  private connecting = new Map<string, Promise<JoinResult>>();

  constructor(
    private env: Omit<VoiceEnv, 'post' | 'stt' | 'tts'> & { ownerId?: string },
    /** null when GROQ_API_KEY or AZURE_SPEECH_KEY/REGION is missing. */
    private speech: Pick<VoiceEnv, 'stt' | 'tts'> | null,
  ) {}

  session(guildId: string): VoiceSession | undefined {
    return this.live.get(guildId)?.session;
  }

  /** Voice names the speech provider offers, or null when it cannot say (no keys, or no list). */
  async knownVoices(): Promise<string[] | null> {
    const list = (await this.speech?.tts.voices?.()) ?? [];
    return list.length ? list : null;
  }

  async join(port: GuildPort, askerId: string, textChannelId: string, query: string | null): Promise<JoinResult> {
    const pending = this.connecting.get(port.id);
    if (pending) {
      await pending.catch(() => {});
      return this.joinNow(port, askerId, textChannelId, query);
    }
    const p = this.joinNow(port, askerId, textChannelId, query);
    this.connecting.set(port.id, p);
    try {
      return await p;
    } finally {
      if (this.connecting.get(port.id) === p) this.connecting.delete(port.id);
    }
  }

  private async joinNow(port: GuildPort, askerId: string, textChannelId: string, query: string | null): Promise<JoinResult> {
    const s = getSettings(this.env.db, port.id);
    if (!s.features.voice) return { ok: false, reason: 'feature_off' };
    if (!this.speech) return { ok: false, reason: 'no_keys' };
    const channels = port.voiceChannels(askerId);
    let target: VoiceChannelInfo | null;
    if (query) target = pickChannel(channels, query);
    else {
      const own = port.voiceChannelOf(askerId);
      if (!own) return { ok: false, reason: 'not_in_voice' };
      target = channels.find((c) => c.id === own) ?? null;
    }
    if (!target) return { ok: false, reason: 'not_found' };
    if (!target.askerCanJoin) return { ok: false, reason: 'not_found' }; // do not reveal channels the asker cannot see
    if (!target.botCanJoin) return { ok: false, reason: 'not_joinable' };

    const old = this.live.get(port.id);
    if (old?.session.channelId === target.id) return { ok: true, channel: target.name };
    if (old) this.leave(port.id);

    let session: VoiceSession | undefined;
    const io = await port.connect(target.id, () => session);
    session = new VoiceSession(
      {
        ...this.env,
        ...this.speech,
        post: (text, videos) => port.send(textChannelId, text, videos),
        // spoken "geh raus" / "komm in Kanal X": same rules as the chat tools, with the speaker as the asker
        control: (userId) => ({
          join: async (q) => {
            const r = await this.join(port, userId, textChannelId, q);
            return r.ok ? `Moved to voice channel "${r.channel}".` : `Could not move: ${r.reason}.`;
          },
          leave: async () => (this.leave(port.id) ? 'Left the voice channel.' : 'Not in a voice channel.'),
        }),
        // "Claudius, schreib Ben ...": into the voice channel's chat, where the session lives
        messenger: (userId) =>
          makeMessenger({
            guildId: port.id,
            requesterId: userId,
            banned: this.env.memory.isBanned(userId, port.id),
            members: () => port.members(),
            channels: () => port.textChannels(userId),
            defaultChannelId: getSettings(this.env.db, port.id).permissions.messageChannelId,
            // the text channel he was called from, never the voice channel's own chat
            currentChannelId: textChannelId,
            post: (channelId, text, mention) => port.send(channelId, text, [], mention),
            // both in his voice channel: he says it there instead of posting
            inMyVoice: (id) => !!session && port.voiceChannelOf(id) === session.channelId,
          }),
        // "Claudius, mute Ben" and his own mute or kick: notes go to the text channel he was called from
        mod: port.modOps
          ? (userId) => {
              const p = getSettings(this.env.db, port.id).permissions;
              return makeVoiceMod({ guildId: port.id, requesterId: userId, modRoleId: p.modRoleId, adminRoleId: p.adminRoleId, ownerId: this.env.ownerId, ops: port.modOps!(textChannelId) });
            }
          : undefined,
      },
      port.id,
      target.id,
      textChannelId,
      io,
    );
    this.live.set(port.id, { session, io, port, aloneSince: null });
    if (s.voice.announce) {
      const always = s.voice.mode === 'always' ? t(s.language, 'voice.announce.always') : '';
      const text = t(s.language, 'voice.announce', { channel: target.name, always });
      // into the voice channel's own chat, where the people listening see it; the calling channel if that fails
      await port.send(target.id, text, []).catch(() => port.send(textChannelId, text, []).catch(() => {}));
    }
    return { ok: true, channel: target.name };
  }

  /** Returns false when there was no session. */
  leave(guildId: string): boolean {
    const l = this.live.get(guildId);
    if (!l) return false;
    this.live.delete(guildId);
    l.session.close();
    l.io.destroy();
    return true;
  }

  /** Call on every voice state change and on a timer: leaves channels that had no human for ALONE_MS. */
  checkAlone(now = Date.now()) {
    for (const [guildId, l] of this.live) {
      if (l.port.humansIn(l.session.channelId) > 0) l.aloneSince = null;
      else if (l.aloneSince === null) l.aloneSince = now;
      else if (now - l.aloneSince >= ALONE_MS) this.leave(guildId);
    }
  }

  /** Discord moved or kicked the bot out, or the channel is gone. */
  disconnected(guildId: string) {
    this.leave(guildId);
  }

  /** Someone dragged Claudius into another channel: follow it, so /voice and the alone check look at the right one. */
  moved(guildId: string, channelId: string) {
    const l = this.live.get(guildId);
    if (!l || l.session.channelId === channelId) return;
    l.session.channelId = channelId;
    l.aloneSince = null;
  }

  leaveAll() {
    for (const g of [...this.live.keys()]) this.leave(g);
  }
}
