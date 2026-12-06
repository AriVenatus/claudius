import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Interaction,
} from 'discord.js';
import type { App } from '../app.js';
import { addQuizPoint, makeQuiz, pollFromSentence, quizTop, roast, splitOptions, summarize } from '../fun.js';
import { languageName, t, usd, type Lang } from '../i18n.js';
import { ConfigError, CostLimitError, guildToday } from '../llm/index.js';
import type { Profile } from '../memory.js';
import { canManageUser, chatAllowed, isAdmin, type MemberInfo } from '../permissions.js';
import { dmEnabled, getSettings, setSetting, type FeatureKey, type GuildSettings } from '../settings.js';
import { randomTool } from '../tools/index.js';
import { formatMs, parseDuration, parseWhen, TimerError } from '../tools/timers.js';
import { youtubeSearch } from '../tools/web.js';
import { handleSettingsComponent, isSettingsComponent, settingsHome } from './settingsUi.js';
import { guildPort } from '../voice/discord.js';

/** Whether a user is a member of the server the interaction comes from. */
async function isMember(i: Interaction, userId: string): Promise<boolean> {
  if (!i.guild) return false;
  return !!(await i.guild.members.fetch(userId).catch(() => null));
}

export function memberInfo(i: Interaction): MemberInfo {
  const m = i.member as GuildMember | null;
  return {
    userId: i.user.id,
    roleIds: m?.roles?.cache ? [...m.roles.cache.keys()] : [],
    manageGuild: !!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild),
  };
}

const FEATURE_OF: Record<string, FeatureKey> = {
  timer: 'timers', stopwatch: 'timers', remind: 'timers', search: 'search', youtube: 'youtube', roastme: 'roastme',
  quiz: 'quiz', poll: 'poll', dice: 'dice', coin: 'dice', pick: 'dice', summary: 'summary', join: 'voice', leave: 'voice', voice: 'voice',
};
const ADMIN_ONLY = new Set(['settings', 'stats', 'admin']);
const ephemeral = { flags: MessageFlags.Ephemeral } as const;

/** Slash replies follow the user's Discord language (it also names the commands), else the server's. */
export function replyLang(locale: string | undefined, fallback: Lang): Lang {
  return locale?.startsWith('de') ? 'de' : locale?.startsWith('en') ? 'en' : fallback;
}

export async function handleInteraction(i: Interaction, app: App): Promise<void> {
  const s = getSettings(app.db, i.guildId);
  const lang = replyLang(i.locale, s.language);
  try {
    if (i.isChatInputCommand()) return await command(i, app, s);
    if ((i.isMessageComponent() || i.isModalSubmit()) && isSettingsComponent(i.customId)) {
      if (!isAdmin(memberInfo(i), s, app.ownerId)) return void (await i.reply({ content: t(lang, 'err.admin'), ...ephemeral }));
      return await handleSettingsComponent(i, app);
    }
    if (i.isButton() && i.customId.startsWith('quiz:')) return await quizAnswer(i, app, lang);
  } catch (e) {
    const msg =
      e instanceof TimerError ? t(lang, e.reason === 'limit' ? 'timer.limit' : 'timer.range')
      : e instanceof CostLimitError ? t(lang, 'err.cost')
      : e instanceof ConfigError ? t(lang, isAdmin(memberInfo(i), s, app.ownerId) ? 'err.config.admin' : 'err.config', { detail: e.message })
      : t(lang, 'err.generic');
    if (e instanceof TimerError && i.isRepliable()) return void (await i.reply({ content: msg, ...ephemeral }).catch(() => {}));
    if (e instanceof ConfigError) console.error('config:', e.message);
    else if (!(e instanceof CostLimitError)) console.error('interaction failed', e);
    if (i.isRepliable()) {
      if (i.deferred || i.replied) await i.editReply({ content: msg }).catch(() => {});
      else await i.reply({ content: msg, ...ephemeral }).catch(() => {});
    }
  }
}

async function command(i: ChatInputCommandInteraction, app: App, s: GuildSettings) {
  const lang = replyLang(i.locale, s.language);
  const name = i.commandName;
  const admin = isAdmin(memberInfo(i), s, app.ownerId);
  if (ADMIN_ONLY.has(name) && !admin) return void (await i.reply({ content: t(lang, 'err.admin'), ...ephemeral }));
  // privacy commands stay available to banned users and with DMs off, so everyone can still see and delete their data
  const privacy = ['optin', 'profile', 'forget', 'help'].includes(name);
  if (!privacy && !i.guildId && !dmEnabled(app.db)) return void (await i.reply({ content: t(lang, 'err.dmoff'), ...ephemeral }));
  if (!privacy && app.memory.isBanned(i.user.id, i.guildId) && !admin) return void (await i.reply({ content: t(lang, 'err.banned'), ...ephemeral }));
  const feature = FEATURE_OF[name];
  if (feature && !s.features[feature]) return void (await i.reply({ content: t(lang, 'err.feature'), ...ephemeral }));
  // Mute and the channel allowlist apply to feature commands; privacy and admin commands always work.
  const where = i.channel?.isThread() ? (i.channel.parentId ?? i.channelId) : i.channelId;
  const allowed = feature ? chatAllowed(s, where) : 'ok';
  if (allowed !== 'ok') return void (await i.reply({ content: t(lang, allowed === 'muted' ? 'err.muted' : 'err.channel'), ...ephemeral }));

  switch (name) {
    case 'optin':
      app.memory.optIn(i.user.id);
      return void (await i.reply({ content: t(lang, 'optin.done'), ...ephemeral }));

    case 'profile': {
      const target = i.options.getUser('user') ?? i.user;
      if (!canManageUser(memberInfo(i), target.id, s, app.ownerId, await isMember(i, target.id))) return void (await i.reply({ content: t(lang, 'err.admin'), ...ephemeral }));
      // yourself and the owner see everything; a server admin only what was said on this server
      const full = target.id === i.user.id || (!!app.ownerId && i.user.id === app.ownerId) || !i.guildId;
      return void (await i.reply({ embeds: [profileEmbed(app, target.id, target.username, lang, full ? undefined : i.guildId!)], ...ephemeral }));
    }

    case 'forget': {
      const target = i.options.getUser('user') ?? i.user;
      if (!canManageUser(memberInfo(i), target.id, s, app.ownerId, await isMember(i, target.id))) return void (await i.reply({ content: t(lang, 'err.admin'), ...ephemeral }));
      const factId = i.options.getInteger('fact');
      if (factId !== null) {
        const ok = app.memory.deleteFact(target.id, factId);
        return void (await i.reply({ content: t(lang, ok ? 'forget.fact' : 'forget.nofact', { id: factId }), ...ephemeral }));
      }
      const timers = app.memory.forget(target.id);
      app.chat.forgetRecent(target.id);
      const done = t(lang, target.id === i.user.id ? 'forget.self' : 'forget.other', { user: target.username });
      return void (await i.reply({ content: timers ? `${done} ${t(lang, 'forget.timers', { n: timers })}` : done, ...ephemeral }));
    }

    case 'timer': {
      const sub = i.options.getSubcommand();
      if (sub === 'start') {
        const ms = parseDuration(i.options.getString('duration', true));
        if (!ms) return void (await i.reply({ content: t(lang, 'timer.bad'), ...ephemeral }));
        const tm = app.timers.create('timer', i.user.id, i.guildId, i.channelId, i.options.getString('name') ?? 'Timer', Date.now() + ms);
        return void (await i.reply(t(lang, 'timer.set', { name: tm.name, time: formatMs(ms) })));
      }
      if (sub === 'list') {
        const l = app.timers.list(i.user.id).filter((x) => x.kind !== 'stopwatch');
        const now = Date.now();
        return void (await i.reply({
          content: l.length ? l.map((x) => `#${x.id} ${x.kind === 'reminder' ? '🔔' : '⏲️'} **${x.name}** — ${formatMs(x.fires_at! - now)}`).join('\n') : t(lang, 'timer.none'),
          ...ephemeral,
        }));
      }
      const n = app.timers.cancel(i.user.id, i.options.getString('name', true).replace(/^#/, ''));
      return void (await i.reply({ content: t(lang, n ? 'timer.cancelled' : 'timer.notfound'), ...ephemeral }));
    }

    case 'stopwatch': {
      const action = i.options.getString('action', true);
      if (action === 'start') {
        const r = app.timers.stopwatchStart(i.user.id, i.guildId, i.channelId);
        return void (await i.reply(t(lang, r === 'started' ? 'sw.started' : 'sw.running')));
      }
      if (action === 'stop') {
        const ms = app.timers.stopwatchStop(i.user.id);
        return void (await i.reply(ms === null ? t(lang, 'sw.none') : t(lang, 'sw.stopped', { time: formatMs(ms) })));
      }
      const sw = app.timers.stopwatch(i.user.id);
      return void (await i.reply(sw ? t(lang, 'sw.status', { time: formatMs(Date.now() - sw.started_at) }) : t(lang, 'sw.none')));
    }

    case 'remind': {
      const at = parseWhen(i.options.getString('when', true), s.timezone);
      if (!at) return void (await i.reply({ content: t(lang, 'remind.bad'), ...ephemeral }));
      app.timers.create('reminder', i.user.id, i.guildId, i.channelId, i.options.getString('text', true), at);
      return void (await i.reply({ content: t(lang, 'remind.set', { time: `<t:${Math.floor(at / 1000)}:F>` }), ...ephemeral }));
    }

    case 'search': {
      await i.deferReply();
      const q = i.options.getString('query', true);
      const r = await app.chat.handle({ userId: i.user.id, userName: i.user.displayName, guildId: i.guildId, channelId: i.channelId, text: `${t(lang, 'search.prompt')} ${q}` });
      return void (await i.editReply(r.text.slice(0, 2000)));
    }

    case 'youtube': {
      if (!app.keys.youtube) return void (await i.reply({ content: t(lang, 'err.nokey', { key: 'YOUTUBE_API_KEY' }), ...ephemeral }));
      await i.deferReply();
      const v = await youtubeSearch(app.keys.youtube, i.options.getString('query', true));
      return void (await i.editReply(v.length ? { embeds: videoEmbeds(v) } : { content: t(lang, 'yt.none') }));
    }

    case 'roastme':
      await i.deferReply();
      return void (await i.editReply((await roast(app, i.guildId, i.user.id, i.user.displayName)).slice(0, 2000)));

    case 'quiz': {
      await i.deferReply();
      const q = await makeQuiz(app, i.guildId, i.user.id, i.options.getString('topic'));
      if (!q) return void (await i.editReply(t(lang, 'err.generic')));
      const quizId = newQuiz(q.answer);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        q.options.map((o, idx) => new ButtonBuilder().setCustomId(`quiz:${quizId}:${idx}`).setLabel(`${'ABCD'[idx]}: ${o}`.slice(0, 80)).setStyle(ButtonStyle.Secondary)),
      );
      return void (await i.editReply({ content: `🧠 **${q.question}**`, components: [row] }));
    }

    case 'poll': {
      const question = i.options.getString('question', true);
      const opts = i.options.getString('options');
      const hours = i.options.getInteger('hours') ?? 24;
      let spec = opts ? { question, options: splitOptions(opts) } : null;
      if (!opts) {
        await i.deferReply();
        spec = await pollFromSentence(app, i.guildId, i.user.id, question);
      }
      if (!spec || spec.options.length < 2) {
        const msg = t(lang, 'poll.bad');
        return void (await (i.deferred ? i.editReply(msg) : i.reply({ content: msg, ...ephemeral })));
      }
      const poll = { poll: { question: { text: spec.question }, answers: spec.options.map((text) => ({ text })), duration: hours, allowMultiselect: false } };
      return void (await (i.deferred ? i.editReply(poll) : i.reply(poll)));
    }

    case 'dice':
      return void (await i.reply(`🎲 ${randomTool({ kind: 'dice', sides: i.options.getInteger('sides') ?? 6, count: i.options.getInteger('count') ?? 1 }, Math.random, t(lang, 'dice.sum'))}`));
    case 'coin':
      return void (await i.reply(`🪙 ${t(lang, Math.random() < 0.5 ? 'coin.heads' : 'coin.tails')}`));
    case 'pick': {
      const o = splitOptions(i.options.getString('options', true));
      return void (await i.reply(o.length ? `🎯 **${randomTool({ kind: 'pick', options: o })}**` : t(lang, 'poll.bad')));
    }

    case 'summary': {
      if (!i.channel || !('messages' in i.channel)) return void (await i.reply({ content: t(lang, 'err.generic'), ...ephemeral }));
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const since = Date.now() - (i.options.getInteger('hours') ?? 3) * 3600_000;
      const msgs = await i.channel.messages.fetch({ limit: 100 });
      const lines = [...msgs.values()]
        .filter((m) => m.createdTimestamp >= since && m.content && !app.memory.isBanned(m.author.id, i.guildId))
        .reverse()
        .map((m) => `${m.member?.displayName ?? m.author.username}: ${m.content}`);
      if (!lines.length) return void (await i.editReply(t(lang, 'summary.empty')));
      return void (await i.editReply((await summarize(app, i.guildId, i.user.id, lines)).slice(0, 2000)));
    }

    case 'join': {
      if (!i.guild) return void (await i.reply({ content: t(lang, 'voice.err.not_found'), ...ephemeral }));
      await i.deferReply(ephemeral); // errors are for the asker only; the join announcement is the public message
      const ch = i.options.getChannel('channel');
      const r = await app.voice.join(guildPort(i.guild, () => app.voice.disconnected(i.guildId!)), i.user.id, i.channelId, ch ? ch.name ?? null : null);
      return void (await i.editReply(r.ok ? t(lang, 'voice.joined', { channel: r.channel }) : t(lang, r.reason === 'no_keys' && admin ? 'voice.err.no_keys.admin' : `voice.err.${r.reason}`)));
    }

    case 'voice':
      return void (await i.reply({ content: voiceStatus(app, i.guildId, s, lang), ...ephemeral }));

    case 'leave':
      return void (await i.reply({ content: t(lang, i.guildId && app.voice.leave(i.guildId) ? 'voice.left' : 'voice.notin'), ...ephemeral }));

    case 'help':
      return void (await i.reply({ embeds: [helpEmbed(lang)], ...ephemeral }));

    case 'settings':
      return void (await i.reply({ ...settingsHome(app, i.guildId, lang), ...ephemeral }));

    case 'stats':
      return void (await i.reply({ embeds: [statsEmbed(app, i.guildId, s, !!app.ownerId && i.user.id === app.ownerId)], ...ephemeral }));

    case 'admin': {
      const sub = i.options.getSubcommand();
      if (sub === 'mute') {
        const min = i.options.getInteger('minutes', true);
        setSetting(app.db, i.guildId, 'mutedUntil', min === 0 ? Number.MAX_SAFE_INTEGER : Date.now() + min * 60_000);
        return void (await i.reply(t(lang, 'admin.muted')));
      }
      if (sub === 'unmute') {
        setSetting(app.db, i.guildId, 'mutedUntil', 0);
        return void (await i.reply(t(lang, 'admin.unmuted')));
      }
      const u = i.options.getUser('user', true);
      if (!i.guildId) return void (await i.reply({ content: t(lang, 'err.generic'), ...ephemeral }));
      // the owner's ban covers every server and DMs; a server admin's ban only their server
      const scope = app.ownerId && i.user.id === app.ownerId ? '*' : i.guildId;
      app.memory.setBanned(u.id, scope, sub === 'ban');
      return void (await i.reply({ content: t(lang, sub === 'ban' ? 'admin.banned' : 'admin.unbanned', { user: u.username }), ...ephemeral }));
    }
  }
}

// shortcut: quiz answers and attempts live in RAM (the answer never goes to Discord); after a restart an open
// quiz just says it has expired. Fine for a game.
const quizzes = new Map<string, { answer: number; tries: Set<string>; solved: boolean }>();

export function newQuiz(answer: number): string {
  const id = Math.random().toString(36).slice(2, 10);
  quizzes.set(id, { answer, tries: new Set(), solved: false });
  if (quizzes.size > 200) quizzes.delete(quizzes.keys().next().value!);
  return id;
}

async function quizAnswer(i: ButtonInteraction, app: App, lang: Lang) {
  const [, id, pickedRaw] = i.customId.split(':');
  const picked = Number(pickedRaw);
  const quiz = quizzes.get(id);
  if (!quiz) return void (await i.reply({ content: t(lang, 'quiz.expired'), ...ephemeral }));
  if (quiz.solved) return void (await i.reply({ content: t(lang, 'quiz.late'), ...ephemeral }));
  if (quiz.tries.has(i.user.id)) return void (await i.reply({ content: t(lang, 'quiz.wrong'), ...ephemeral }));
  quiz.tries.add(i.user.id);
  if (picked !== quiz.answer) return void (await i.reply({ content: t(lang, 'quiz.wrong'), ...ephemeral }));
  quiz.solved = true; // synchronous check-and-set: only the first correct click scores
  // The message is edited once by the first correct click; later clicks see disabled buttons.
  if (i.guildId) addQuizPoint(app, i.guildId, i.user.id);
  const rows = i.message.components.map((r: any) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      r.components.map((b: any) => ButtonBuilder.from(b).setDisabled(true).setStyle(b.customId === i.customId ? ButtonStyle.Success : ButtonStyle.Secondary)),
    ),
  );
  const top = i.guildId ? quizTop(app, i.guildId).map((x, n) => `${n + 1}. <@${x.user_id}> — ${x.points}`).join('\n') : '';
  await i.update({ content: `${i.message.content}\n\n✅ ${t(lang, 'quiz.winner', { user: `<@${i.user.id}>` })}\n${top}`, components: rows, allowedMentions: { users: [] } });
}

/** Short first-run hello; the full list lives in /hilfe. */
export function welcomeEmbed(lang: Lang) {
  return new EmbedBuilder().setTitle(t(lang, 'welcome.title')).setColor(0x5865f2).setDescription(t(lang, 'welcome.intro'));
}

export function helpEmbed(lang: Lang) {
  return new EmbedBuilder()
    .setTitle(t(lang, 'help.title'))
    .setColor(0x5865f2)
    .setDescription(t(lang, 'help.intro'))
    .addFields(
      { name: t(lang, 'help.chat'), value: t(lang, 'help.chat.v') },
      { name: t(lang, 'help.memory'), value: t(lang, 'help.memory.v') },
      { name: t(lang, 'help.time'), value: t(lang, 'help.time.v') },
      { name: t(lang, 'help.web'), value: t(lang, 'help.web.v') },
      { name: t(lang, 'help.voice'), value: t(lang, 'help.voice.v') },
      { name: t(lang, 'help.fun'), value: t(lang, 'help.fun.v') },
      { name: t(lang, 'help.admin'), value: t(lang, 'help.admin.v') },
    );
}

export function videoEmbeds(v: { title: string; url: string; channel: string; thumbnail: string }[]) {
  return v.slice(0, 5).map((x) => new EmbedBuilder().setTitle(x.title.slice(0, 256)).setURL(x.url).setAuthor({ name: x.channel.slice(0, 256) || 'YouTube' }).setImage(x.thumbnail || null).setColor(0xff0033));
}

function profileLines(p: Profile, lang: Lang): string {
  const lines = [
    p.tone && `${t(lang, 'profile.tone')}: ${p.tone}`,
    p.insults && `${t(lang, 'profile.insults')}: ${t(lang, `profile.insults.${p.insults}`)}`,
    p.language && `${t(lang, 'profile.language')}: ${languageName(p.language, lang)}`,
  ].filter(Boolean);
  return (lines.join('\n') || t(lang, 'profile.empty')).slice(0, 1024);
}

function profileEmbed(app: App, userId: string, name: string, lang: Lang, onlyPlace?: string) {
  const d = app.memory.export(userId, onlyPlace);
  const where = (place: string) => (place === 'dm' ? 'DM' : t(lang, 'profile.server'));
  const facts = d.facts.map((f) => `#${f.id} ${f.text} · ${where(f.place)}`).join('\n') || '—';
  const notes = d.groupNotes.map((n) => n.note).join('\n') || '—';
  return new EmbedBuilder()
    .setTitle(t(lang, 'profile.title', { user: name }))
    .setColor(0x5865f2)
    .addFields(
      { name: t(lang, 'profile.optin'), value: d.optedIn ? '✅' : '❌ /optin' },
      { name: t(lang, 'profile.style'), value: profileLines(d.profile, lang) },
      { name: t(lang, 'profile.facts', { n: d.facts.length }), value: facts.slice(0, 1024) },
      { name: t(lang, 'profile.episodes', { n: d.episodes.length }), value: (d.episodes.slice(0, 5).join('\n') || '—').slice(0, 1024) },
      { name: t(lang, 'profile.groupnotes'), value: notes.slice(0, 1024) },
      { name: t(lang, 'profile.messages'), value: String(d.storedMessages) },
    )
    .setFooter({ text: t(lang, 'profile.footer') });
}

function statsEmbed(app: App, guildId: string | null, s: GuildSettings, owner: boolean) {
  const day = guildToday(app.db, guildId);
  const rows = app.db
    .prepare('SELECT model, purpose, COUNT(*) AS calls, SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cost_usd) AS c FROM usage WHERE guild_id IS ? AND day = ? GROUP BY model, purpose')
    .all(guildId, day) as { model: string; purpose: string; calls: number; i: number; o: number; c: number }[];
  const month = (app.db.prepare('SELECT COALESCE(SUM(cost_usd),0) AS c FROM usage WHERE guild_id IS ? AND day >= ?').get(guildId, day.slice(0, 8) + '01') as { c: number }).c;
  const total = rows.reduce((a, r) => a + r.c, 0);
  const users = (app.db.prepare('SELECT COUNT(*) AS n FROM users WHERE opted_in = 1').get() as { n: number }).n;
  const lang = s.language;
  return new EmbedBuilder()
    .setTitle(t(lang, 'stats.title'))
    .setColor(0x5865f2)
    .setDescription(
      [
        t(lang, 'stats.today', { cost: usd(total, lang, 4), limit: usd(s.limits.dailyCostUsd, lang) }),
        t(lang, 'stats.month', { cost: usd(month, lang, 4) }),
        ...(owner ? [t(lang, 'stats.users', { n: users })] : []),
        '',
        ...rows.map((r) => `\`${r.model}\` ${r.purpose}: ${r.calls}× · ${r.i + r.o} ${t(lang, 'stats.tokens')} · ${usd(r.c, lang, 4)}`),
      ].join('\n'),
    );
}


/** /voice: where Claudius is, how he listens, and what voice cost today on this server. */
export function voiceStatus(app: App, guildId: string | null, s: GuildSettings, lang: Lang): string {
  const v = guildId ? app.voice.session(guildId) : undefined;
  const cost = guildId
    ? (app.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage WHERE guild_id = ? AND day = ? AND purpose IN ('stt', 'tts', 'gate')").get(guildId, guildToday(app.db, guildId)) as { c: number }).c
    : 0;
  return [
    v ? t(lang, 'voice.status.in', { channel: `<#${v.channelId}>`, since: since(Date.now() - v.startedAt, lang), heard: heard(v.heardSeconds) }) : t(lang, 'voice.notin'),
    t(lang, 'voice.status.mode', { mode: t(lang, s.voice.mode === 'always' ? 'voice.mode.always' : 'voice.mode.wake') }),
    t(lang, 'voice.status.cost', { cost: usd(cost, lang, cost > 0 && cost < 1 ? 4 : 2) }),
  ].join('\n');
}

const since = (ms: number, lang: Lang) => (ms < 60_000 ? t(lang, 'voice.status.since.now') : t(lang, 'voice.status.since', { minutes: String(Math.round(ms / 60_000)) }));
const heard = (sec: number) => (sec < 90 ? `${Math.round(sec)} s` : `${Math.round(sec / 60)} min`);
