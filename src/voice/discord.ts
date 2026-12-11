import { Readable } from 'node:stream';
import {
  AudioPlayerStatus,
  EndBehaviorType,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
} from '@discordjs/voice';
import { ChannelType, PermissionFlagsBits, type Guild, type VoiceBasedChannel } from 'discord.js';
import prism from 'prism-media';
import { videoEmbeds } from '../commands/handlers.js';
import { monoToStereo, monoToStereoStream, RATE } from './audio.js';
import type { ChannelRef, MemberRef } from '../tools/messenger.js';
import type { ModOps } from '../tools/moderation.js';
import type { GuildPort } from './manager.js';
import type { VoiceSession } from './session.js';

/** How long a pause ends an utterance. Shorter answers sooner, too short cuts into thinking pauses. */
const SILENCE_MS = 600;
/** Human members and the names people call them by, for pinging on request. */
export const guildMembers = (guild: Guild): MemberRef[] =>
  [...guild.members.cache.values()].filter((m) => !m.user.bot).map((m) => ({ id: m.id, names: [m.displayName, m.user.username, m.user.globalName ?? ''].filter(Boolean) }));

/** Normal text channels (no voice channel chats) a member can read and Claudius can write in. */
export const textChannelsFor = (guild: Guild, userId: string): ChannelRef[] => {
  const member = guild.members.cache.get(userId);
  const me = guild.members.me;
  if (!member || !me) return [];
  return [...guild.channels.cache.values()]
    .filter((c) => c.type === ChannelType.GuildText && c.permissionsFor(member).has(PermissionFlagsBits.ViewChannel) && c.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))
    .map((c) => ({ id: c.id, name: c.name }));
};

/** Mute, move and kick through discord.js; needs the "Mute Members" and "Move Members" permissions. Notes go to logChannelId. */
export function modOps(guild: Guild, logChannelId: string): ModOps {
  const member = (id: string) => {
    const m = guild.members.cache.get(id);
    if (!m) throw new Error('member not found');
    return m;
  };
  return {
    members: () => guildMembers(guild),
    voiceChannelOf: (id) => guild.voiceStates.cache.get(id)?.channelId ?? null,
    voiceChannels: () => [...guild.channels.cache.values()].filter((c) => c.type === ChannelType.GuildVoice).map((c) => ({ id: c.id, name: c.name })),
    info: (id) => {
      const m = guild.members.cache.get(id);
      return m ? { roleIds: [...m.roles.cache.keys()], manageGuild: m.permissions.has(PermissionFlagsBits.ManageGuild) } : null;
    },
    mute: async (id, on, reason) => void (await member(id).voice.setMute(on, reason)),
    move: async (id, channelId, reason) => void (await member(id).voice.setChannel(channelId, reason)),
    kick: async (id, reason) => void (await member(id).voice.disconnect(reason)),
    async log(text) {
      const ch = guild.channels.cache.get(logChannelId);
      if (ch?.isSendable()) await ch.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } });
    },
  };
}

const MAX_UTTERANCE_BYTES = 30 * RATE * 4; // 30 s of 48 kHz stereo s16le

/** The real GuildPort: discord.js for channels and members, @discordjs/voice for audio. All audio stays in memory. */
export function guildPort(guild: Guild, onDisconnect: () => void): GuildPort {
  const voiceChannels = () => [...guild.channels.cache.values()].filter((c): c is VoiceBasedChannel => c.type === ChannelType.GuildVoice);
  return {
    id: guild.id,
    voiceChannels(askerId) {
      const asker = guild.members.cache.get(askerId);
      return voiceChannels().map((c) => ({
        id: c.id,
        name: c.name,
        askerCanJoin: !!asker && c.permissionsFor(asker).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]),
        botCanJoin: c.joinable && !!guild.members.me && c.permissionsFor(guild.members.me).has(PermissionFlagsBits.Speak),
      }));
    },
    voiceChannelOf: (userId) => guild.voiceStates.cache.get(userId)?.channelId ?? null,
    humansIn: (channelId) => voiceChannels().find((c) => c.id === channelId)?.members.filter((m) => !m.user.bot).size ?? 0,

    async connect(channelId, session) {
      const connection = joinVoiceChannel({ channelId, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: false });
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch((e) => {
        connection.destroy();
        throw e;
      });
      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        // a channel switch reconnects by itself; anything else means we were kicked or the channel is gone
        try {
          await Promise.race([entersState(connection, VoiceConnectionStatus.Signalling, 5_000), entersState(connection, VoiceConnectionStatus.Connecting, 5_000)]);
        } catch {
          onDisconnect();
        }
      });
      const player = createAudioPlayer();
      connection.subscribe(player);
      const listening = new Set<string>();

      connection.receiver.speaking.on('start', (userId) => {
        if (guild.members.cache.get(userId)?.user.bot) return;
        if (listening.has(userId)) return;
        listening.add(userId);
        const opus = connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: SILENCE_MS } });
        const decoder = new prism.opus.Decoder({ rate: RATE, channels: 2, frameSize: 960 });
        const chunks: Buffer[] = [];
        let size = 0;
        opus.pipe(decoder).on('data', (b: Buffer) => {
          if (size >= MAX_UTTERANCE_BYTES) {
            // cap: 30 s per utterance. Destroying the source does not end the decoder, so finish by hand,
            // or this speaker would stay in `listening` and never be heard again.
            opus.destroy();
            return done();
          }
          chunks.push(b);
          size += b.length;
        });
        const done = () => {
          if (!listening.delete(userId)) return;
          const member = guild.members.cache.get(userId);
          const pcm = Buffer.concat(chunks);
          chunks.length = 0;
          void session()?.utterance(userId, member?.displayName ?? 'someone', pcm).catch((e) => console.error('voice utterance failed', e));
        };
        decoder.on('end', done).on('close', done).on('error', done);
        opus.on('error', done).on('close', done);
      });

      return {
        get playing() {
          return player.state.status === AudioPlayerStatus.Playing || player.state.status === AudioPlayerStatus.Buffering;
        },
        play(pcmMono48) {
          return new Promise<void>((resolve) => {
            const pcm = Buffer.isBuffer(pcmMono48) ? Readable.from([monoToStereo(pcmMono48)]) : pcmMono48.pipe(monoToStereoStream());
            player.play(createAudioResource(pcm, { inputType: StreamType.Raw }));
            const end = () => {
              player.off(AudioPlayerStatus.Idle, end);
              resolve();
            };
            player.on(AudioPlayerStatus.Idle, end);
          });
        },
        stop: () => void player.stop(true),
        destroy() {
          player.stop(true);
          connection.destroy();
        },
      };
    },

    members: () => guildMembers(guild),
    modOps: (logChannelId) => modOps(guild, logChannelId),
    textChannels: (userId) => textChannelsFor(guild, userId),
    async send(channelId, text, videos, mentionUserId) {
      const ch = guild.channels.cache.get(channelId);
      if (!ch?.isSendable()) return;
      if (text) await ch.send({ content: text.slice(0, 2000), allowedMentions: { parse: [], users: mentionUserId ? [mentionUserId] : [] } });
      if (videos.length) await ch.send({ embeds: videoEmbeds(videos) });
    },
  };
}
