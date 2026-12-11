import { ChannelType, Client, Events, GatewayIntentBits, Partials, REST, Routes, type Guild, type Message } from 'discord.js';
import type { App } from './app.js';
import { COMMANDS } from './commands/defs.js';
import { handleInteraction, videoEmbeds, welcomeEmbed } from './commands/handlers.js';
import { dailyQuestion, dueDailyQuestions } from './fun.js';
import { t } from './i18n.js';
import { ConfigError, CostLimitError } from './llm/index.js';
import { chatAllowed } from './permissions.js';
import { syncProfile } from './profile.js';
import type { VoiceControl } from './tools/index.js';
import { makeMessenger, type Messenger } from './tools/messenger.js';
import { makeVoiceMod } from './tools/moderation.js';
import { guildMembers, guildPort, modOps, textChannelsFor } from './voice/discord.js';
import type { JoinResult } from './voice/manager.js';
import { dmEnabled, getSettings } from './settings.js';
import type { TimerRow } from './tools/timers.js';

export function createClient(): Client {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.GuildVoiceStates, // Phase 2
    ],
    partials: [Partials.Channel], // needed to receive DMs
    allowedMentions: { parse: [] }, // no pings from user or model text; timer pings name their user explicitly
  });
}

/** Mention, reply to one of Claudius' messages, or a DM. */
export async function isAddressed(msg: Message, botId: string): Promise<boolean> {
  if (!msg.guildId) return true;
  if (msg.mentions.users.has(botId)) return true;
  // Discord sometimes inserts the bot's managed role instead of the bot user when you type @Claudius
  const botRole = msg.guild?.members.me?.roles.botRole;
  if (botRole && msg.mentions.roles.has(botRole.id)) return true;
  if (msg.reference?.messageId) {
    const ref = await msg.fetchReference().catch(() => null);
    return ref?.author.id === botId;
  }
  return false;
}

export function stripMention(text: string, botId: string, botRoleId?: string): string {
  let out = text.replace(new RegExp(`<@!?${botId}>`, 'g'), '');
  if (botRoleId) out = out.replaceAll(`<@&${botRoleId}>`, '');
  return out.trim();
}

export async function onMessage(msg: Message, app: App, botId: string): Promise<void> {
  if (msg.author.bot || !msg.content || !(await isAddressed(msg, botId))) return;
  if (app.memory.isBanned(msg.author.id, msg.guildId)) return;
  const s = getSettings(app.db, msg.guildId);
  if (!msg.guildId && !dmEnabled(app.db)) return; // DMs off: stay silent
  const parentId = msg.channel.isThread() ? msg.channel.parentId : null;
  const allowed = chatAllowed(s, parentId ?? msg.channelId);
  if (allowed !== 'ok') return;
  const text = stripMention(msg.content, botId, msg.guild?.members.me?.roles.botRole?.id);
  if (!text) return;
  if ('sendTyping' in msg.channel) await msg.channel.sendTyping().catch(() => {});
  try {
    const r = await app.chat.handle(
      {
        userId: msg.author.id,
        userName: msg.member?.displayName ?? msg.author.displayName,
        guildId: msg.guildId,
        channelId: msg.channelId,
        text,
        emojis: msg.guild ? [...msg.guild.emojis.cache.values()].filter((e) => e.available).map((e) => e.toString()) : [],
      },
      {
        voice: msg.guild ? voiceControl(app, msg.guild, msg.author.id, msg.channelId) : undefined,
        messenger: msg.guild ? channelMessenger(app, msg.guild, msg.author.id, msg.channelId) : undefined,
        mod: msg.guild
          ? makeVoiceMod({ guildId: msg.guild.id, requesterId: msg.author.id, modRoleId: s.permissions.modRoleId, adminRoleId: s.permissions.adminRoleId, ownerId: app.ownerId, ops: modOps(msg.guild, msg.channelId) })
          : undefined,
        react: async (emoji) => void (await msg.react(emoji)),
      },
    );
    // empty text: he only reacted with an emoji
    if (r.text) await msg.reply({ content: r.text.slice(0, 2000), allowedMentions: { repliedUser: false } });
    if (r.videos.length && 'send' in msg.channel) await msg.channel.send({ embeds: videoEmbeds(r.videos) });
    for (const gif of r.gifs) if ('send' in msg.channel) await msg.channel.send({ content: gif, allowedMentions: { parse: [] } });
  } catch (e) {
    if (e instanceof CostLimitError) await msg.reply(t(s.language, 'err.cost')).catch(() => {});
    else if (e instanceof ConfigError) {
      console.error('config:', e.message); // details stay in the log; the channel only gets a short hint
      await msg.reply(t(s.language, 'err.config')).catch(() => {});
    }
    else {
      console.error('chat failed', e);
      await msg.reply(t(s.language, 'err.generic')).catch(() => {});
    }
  }
}

export async function notifyTimer(client: Client, app: App, tm: TimerRow): Promise<void> {
  const lang = getSettings(app.db, tm.guild_id).language;
  const channel = await client.channels.fetch(tm.channel_id).catch(() => null);
  const text = tm.kind === 'reminder' ? t(lang, 'remind.fire', { user: `<@${tm.user_id}>`, text: tm.name }) : t(lang, 'timer.fire', { user: `<@${tm.user_id}>`, name: tm.name });
  if (channel?.isSendable()) await channel.send({ content: text, allowedMentions: { users: [tm.user_id] } });
  else await (await client.users.fetch(tm.user_id)).send(text); // channel gone: fall back to DM
}

export async function registerCommands(token: string, appId: string, guildId?: string): Promise<void> {
  const rest = new REST().setToken(token);
  // Guild commands appear instantly (good for a test server); global ones can take up to an hour.
  await rest.put(guildId ? Routes.applicationGuildCommands(appId, guildId) : Routes.applicationCommands(appId), { body: COMMANDS });
}

export async function startBot(app: App, token: string, opts: { devGuildId?: string } = {}): Promise<Client> {
  const client = createClient();
  client.once(Events.ClientReady, async (c) => {
    console.log(`Claudius online as ${c.user.tag} in ${c.guilds.cache.size} server(s)`);
    const changed = await syncProfile(app.db, c.user);
    if (changed.length) console.log(`bot profile updated: ${changed.join(', ')}`);
    try {
      await registerCommands(token, c.user.id, opts.devGuildId);
    } catch (e) {
      console.error('slash command registration failed; the bot keeps running, restart to retry', e);
    }
    // fill the member cache once, so the group-note name filter knows every member (fine for friend-sized servers)
    for (const g of c.guilds.cache.values()) await g.members.fetch().catch(() => {});
    app.timers.start();
    setInterval(() => void postDailyQuestions(client, app), 60_000);
    const prune = () => app.memory.pruneMessages(30);
    prune();
    setInterval(prune, 6 * 3600_000);
  });
  client.on(Events.VoiceStateUpdate, (before, after) => {
    // the bot itself was disconnected or kicked: end the session
    if (after.id === client.user?.id) {
      if (!after.channelId) app.voice.disconnected(after.guild.id);
      else app.voice.moved(after.guild.id, after.channelId);
    }
    app.voice.checkAlone();
  });
  setInterval(() => app.voice.checkAlone(), 30_000).unref();
  client.on(Events.GuildCreate, (g) => void (welcome(g, app), g.members.fetch().catch(() => {})));
  client.on(Events.MessageCreate, (m) => void onMessage(m, app, client.user!.id));
  client.on(Events.InteractionCreate, (i) => void handleInteraction(i, app));
  await client.login(token);
  return client;
}

/** First run on a new server: introduce Claudius in the system channel (or the first channel it may write to). */
async function welcome(g: Guild, app: App) {
  const lang = getSettings(app.db, g.id).language;
  const me = g.members.me;
  const ch =
    (g.systemChannel && me && g.systemChannel.permissionsFor(me).has('SendMessages') ? g.systemChannel : null) ??
    g.channels.cache.find((c) => c.type === ChannelType.GuildText && !!me && c.permissionsFor(me).has('SendMessages'));
  if (ch?.isSendable()) await ch.send({ embeds: [welcomeEmbed(lang)] }).catch(() => {});
}

async function postDailyQuestions(client: Client, app: App) {
  for (const { guildId, channelId } of dueDailyQuestions(app)) {
    try {
      const ch = await client.channels.fetch(channelId);
      if (ch?.isSendable()) await ch.send(`❓ ${await dailyQuestion(app, guildId)}`);
    } catch (e) {
      if (!(e instanceof CostLimitError)) console.error('daily question failed', guildId, e);
    }
  }
}

/** What the chat model may do with voice channels, answered in plain English for the model to retell. */
export function voiceControl(app: App, guild: Guild, askerId: string, textChannelId: string): VoiceControl {
  const say: Record<Exclude<JoinResult, { ok: true }>['reason'], string> = {
    no_keys: 'Voice is not set up on this bot (GROQ_API_KEY and AZURE_SPEECH_KEY/REGION missing). Tell the user.',
    not_in_voice: 'The asker is not in a voice channel. Ask them to join one first or to name a channel.',
    not_found: 'No voice channel with that name that the asker can join.',
    no_access: 'The asker cannot join that channel.',
    not_joinable: 'Claudius lacks permission to connect or speak in that channel, or it is full.',
    feature_off: 'Voice is switched off on this server.',
  };
  return {
    async join(channel) {
      const r = await app.voice.join(guildPort(guild, () => app.voice.disconnected(guild.id)), askerId, textChannelId, channel);
      return r.ok ? `Joined voice channel "${r.channel}".` : say[r.reason];
    },
    async leave() {
      return app.voice.leave(guild.id) ? 'Left the voice channel.' : 'Claudius was not in a voice channel.';
    },
  };
}

/** "@Claudius schreib Ben, ...": pings Ben in the channel the request came from. */
function channelMessenger(app: App, guild: Guild, requesterId: string, channelId: string): Messenger {
  return makeMessenger({
    guildId: guild.id,
    requesterId,
    banned: app.memory.isBanned(requesterId, guild.id),
    members: () => guildMembers(guild),
    channels: () => textChannelsFor(guild, requesterId),
    defaultChannelId: getSettings(app.db, guild.id).permissions.messageChannelId,
    currentChannelId: channelId,
    post: async (target, text, mention) => {
      const ch = guild.channels.cache.get(target);
      if (ch?.isSendable()) await ch.send({ content: text, allowedMentions: { parse: [], users: [mention] } });
    },
  });
}
