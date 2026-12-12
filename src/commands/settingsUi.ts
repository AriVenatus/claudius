import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { readFileSync } from 'node:fs';
import type { App } from '../app.js';
import { t, usd, type Lang } from '../i18n.js';
import { spentToday, spentTotal } from '../llm/index.js';
import { fitsSlot, VOICE_NAME } from '../voice/tts.js';
import { dmEnabled, getSettings, setDmEnabled, setSetting, type FeatureKey, type GuildSettings } from '../settings.js';

const CATS = ['ai', 'voice', 'persona', 'language', 'features', 'limits', 'permissions'] as const;
type Cat = (typeof CATS)[number];
const FEATURES: FeatureKey[] = ['search', 'youtube', 'timers', 'roastme', 'quiz', 'poll', 'dice', 'summary', 'dailyQuestion', 'groupNote', 'voice', 'messageUser', 'gifs', 'voiceMod', 'autoMute', 'autoKick'];

/** A short list of Azure neural voices per language; any other one can be typed in (set:voice:custom). */
export const VOICES: Record<'de' | 'en', [string, 'male' | 'female'][]> = {
  de: [['de-DE-ConradNeural', 'male'], ['de-DE-KillianNeural', 'male'], ['de-DE-FlorianMultilingualNeural', 'male'], ['de-DE-BerndNeural', 'male'], ['de-DE-KlausNeural', 'male'], ['de-DE-KatjaNeural', 'female'], ['de-DE-AmalaNeural', 'female'], ['de-DE-SeraphinaMultilingualNeural', 'female']],
  en: [['en-US-AndrewNeural', 'male'], ['en-US-BrianNeural', 'male'], ['en-US-GuyNeural', 'male'], ['en-US-DavisNeural', 'male'], ['en-GB-RyanNeural', 'male'], ['en-US-AvaNeural', 'female'], ['en-US-EmmaNeural', 'female'], ['en-GB-SoniaNeural', 'female']],
};
/** "Conrad · male · US" reads better than the Azure id; the id stays visible as the description. */
export const voiceLabel = (id: string, lang: Lang) => {
  const [, region, name] = id.match(/^[a-z]{2,3}-([A-Z]{2})-(.+?)(Multilingual)?Neural$/) ?? [];
  const known = [...VOICES.de, ...VOICES.en].find(([v]) => v === id);
  return name ? [name, known ? t(lang, `set.voice.${known[1]}`) : null, region, id.includes('Multilingual') ? 'multilingual' : null].filter(Boolean).join(' · ') : id;
};
const voiceOptions = (list: [string, string][], current: string, lang: Lang) =>
  [...new Set([current, ...list.map(([v]) => v)])].slice(0, 25).map((v) => ({ label: voiceLabel(v, lang), description: v, value: v, default: v === current }));

/** Dropdown choices: every model priced in config/prices.json, plus the current one. Anything else via set:ai:models. */
const MODELS = Object.keys(JSON.parse(readFileSync(new URL('../../config/prices.json', import.meta.url), 'utf8'))).filter((k) => !k.startsWith('_') && k !== 'default' && k !== 'fake');
const modelOptions = (current: string) => [...new Set([current, ...MODELS])].slice(0, 25).map((m) => ({ label: m.slice(0, 100), value: m, default: m === current }));
const AI_SELECTS = [['set:ai.chatModel', 'set.ai.chat'], ['set:ai.gateModel', 'set.ai.gate'], ['set:ai.profileModel', 'set.ai.profile']] as const;

export const isSettingsComponent = (id: string) => id.startsWith('set:');

type View = { embeds: EmbedBuilder[]; components: ActionRowBuilder<any>[] };

const btn = (id: string, label: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const row = (...c: any[]) => new ActionRowBuilder<any>().addComponents(...c);
const onOff = (b: boolean) => (b ? '✅' : '❌');

export function settingsHome(app: App, guildId: string | null, lang: Lang): View {
  const s = getSettings(app.db, guildId);
  const embed = new EmbedBuilder()
    .setTitle(t(lang, 'set.title'))
    .setColor(0x5865f2)
    .setDescription(t(lang, 'set.intro'))
    .addFields(
      { name: t(lang, 'set.cat.ai'), value: `\`${s.ai.chatModel}\``, inline: true },
      { name: t(lang, 'set.cat.language'), value: `${s.language} · ${s.timezone}`, inline: true },
      { name: t(lang, 'set.cat.limits'), value: t(lang, 'set.limits.short', { limit: usd(s.limits.dailyCostUsd, lang) }), inline: true },
      { name: t(lang, 'set.cat.features'), value: FEATURES.filter((f) => s.features[f]).map((f) => t(lang, `feat.${f}`)).join(', ') || '—' },
    );
  return { embeds: [embed], components: [catSelect(lang)] };
}

function catSelect(lang: Lang) {
  return row(
    new StringSelectMenuBuilder()
      .setCustomId('set:cat')
      .setPlaceholder(t(lang, 'set.pick'))
      .addOptions(CATS.map((c) => ({ label: t(lang, `set.cat.${c}`), value: c }))),
  );
}

// a chat costs fractions of a cent: 2 digits would show $0.00 for days of use
const cost = (n: number, lang: Lang) => usd(n, lang, n > 0 && n < 1 ? 4 : 2);

export function categoryView(app: App, guildId: string | null, cat: Cat, lang: Lang, isOwner: boolean): View {
  const s = getSettings(app.db, guildId);
  const e = new EmbedBuilder().setTitle(`${t(lang, 'set.title')} · ${t(lang, `set.cat.${cat}`)}`).setColor(0x5865f2);
  const back = btn('set:home', t(lang, 'set.back'));
  const comps: ActionRowBuilder<any>[] = [];
  switch (cat) {
    case 'ai':
      e.setDescription(
        [
          `${t(lang, 'set.ai.chat')}: \`${s.ai.chatModel}\``,
          `${t(lang, 'set.ai.gate')}: \`${s.ai.gateModel}\``,
          `${t(lang, 'set.ai.profile')}: \`${s.ai.profileModel}\``,
          `${t(lang, 'set.ai.embed')}: \`${app.embedderChoice()}\`${isOwner ? '' : ` (${t(lang, 'set.owneronly')})`}`,
          '',
          t(lang, 'set.ai.hint'),
        ].join('\n'),
      );
      for (const [id, label] of AI_SELECTS)
        comps.push(row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(t(lang, label)).addOptions(modelOptions(s.ai[id.slice(7) as 'chatModel']))));
      comps.push(row(btn('set:ai:models', t(lang, 'set.ai.edit')), ...(isOwner && app.apiEmbeddingsAvailable ? [btn('set:ai:embed', t(lang, 'set.ai.embedswitch'))] : []), back));
      break;
    case 'voice':
      e.setDescription(
        [
          t(lang, 'set.voice.note'),
          '',
          `${t(lang, 'set.voice.voiceDe')}: ${voiceLabel(s.voice.voiceDe, lang)}`,
          `${t(lang, 'set.voice.voiceEn')}: ${voiceLabel(s.voice.voiceEn, lang)}`,
          `${t(lang, 'set.voice.announce')}: ${onOff(s.voice.announce)}`,
          '',
          t(lang, 'set.voice.gallery'),
        ].join('\n'),
      );
      comps.push(
        row(new StringSelectMenuBuilder().setCustomId('set:voice.mode').addOptions(
          { label: t(lang, 'set.voice.wake'), value: 'wake', default: s.voice.mode === 'wake' },
          { label: t(lang, 'set.voice.always'), value: 'always', default: s.voice.mode === 'always' },
        )),
        row(new StringSelectMenuBuilder().setCustomId('set:voice.interjectLevel').addOptions(
          (['low', 'normal', 'high'] as const).map((v) => ({ label: `${t(lang, 'set.voice.interject')}: ${t(lang, `set.level.${v}`)}`, value: v, default: s.voice.interjectLevel === v })),
        )),
        row(new StringSelectMenuBuilder().setCustomId('set:voice.voiceDe').setPlaceholder(t(lang, 'set.voice.voiceDe')).addOptions(voiceOptions(VOICES.de, s.voice.voiceDe, lang))),
        row(new StringSelectMenuBuilder().setCustomId('set:voice.voiceEn').setPlaceholder(t(lang, 'set.voice.voiceEn')).addOptions(voiceOptions(VOICES.en, s.voice.voiceEn, lang))),
        row(
          btn('set:toggle:voice.bargeIn', `${t(lang, 'set.voice.bargein')} ${onOff(s.voice.bargeIn)}`),
          btn('set:toggle:voice.announce', `${t(lang, 'set.voice.announce')} ${onOff(s.voice.announce)}`),
          btn('set:voice:custom', t(lang, 'set.voice.custom')),
          back,
        ),
      );
      break;
    case 'persona': {
      const text = s.persona ?? defaultPersona(lang);
      const note = guildId ? app.memory.getGroupNote(guildId) : '';
      e.setDescription(`${s.persona ? t(lang, 'set.persona.custom') : t(lang, 'set.persona.default')}\n\`\`\`\n${text.slice(0, 2500)}\n\`\`\`\n${t(lang, 'set.persona.limits')}`);
      e.addFields({ name: t(lang, 'set.groupnote'), value: (note ? `\`\`\`\n${note.slice(0, 900)}\n\`\`\`` : t(lang, 'set.groupnote.empty')) + `\n${t(lang, 'set.groupnote.hint')}` });
      comps.push(row(btn('set:persona:edit', t(lang, 'set.edit'), ButtonStyle.Primary), btn('set:persona:reset', t(lang, 'set.reset'), ButtonStyle.Danger), btn('set:groupnote:clear', t(lang, 'set.groupnote.clear'), ButtonStyle.Danger), back));
      break;
    }
    case 'language':
      e.setDescription(`${t(lang, 'set.lang.current')}: **${s.language}** · ${t(lang, 'set.lang.tz')}: **${s.timezone}**`);
      comps.push(
        row(new StringSelectMenuBuilder().setCustomId('set:language').addOptions(
          { label: 'Deutsch', value: 'de', default: s.language === 'de' },
          { label: 'English', value: 'en', default: s.language === 'en' },
        )),
        row(btn('set:tz', t(lang, 'set.lang.tzedit')), back),
      );
      break;
    case 'features':
      e.setDescription(
        [
          ...FEATURES.map((f) => `${onOff(s.features[f])} ${t(lang, `feat.${f}`)}`),
          '',
          `${t(lang, 'set.dq')}: ${s.dailyQuestion.channelId ? `<#${s.dailyQuestion.channelId}>` : t(lang, 'set.dq.none')} · ${s.dailyQuestion.time} (${s.timezone})`,
        ].join('\n'),
      );
      comps.push(
        row(new StringSelectMenuBuilder().setCustomId('set:features').setMinValues(0).setMaxValues(FEATURES.length).setPlaceholder(t(lang, 'set.features.pick'))
          .addOptions(FEATURES.map((f) => ({ label: t(lang, `feat.${f}`), value: f, default: s.features[f] })))),
        row(new ChannelSelectMenuBuilder().setCustomId('set:dq.channel').setPlaceholder(t(lang, 'set.dq.channel')).setChannelTypes(ChannelType.GuildText).setMinValues(0).setMaxValues(1)),
        row(btn('set:dq.time', t(lang, 'set.dq.time')), back),
      );
      break;
    case 'limits':
      e.setDescription(
        `${t(lang, 'set.limits.desc', { limit: usd(s.limits.dailyCostUsd, lang), tz: s.timezone })}\n\n` +
          t(lang, 'set.limits.spent', { today: cost(spentToday(app.db, guildId), lang), total: cost(spentTotal(app.db, guildId), lang) }),
      );
      comps.push(row(btn('set:limits', t(lang, 'set.edit'), ButtonStyle.Primary), back));
      break;
    case 'permissions':
      e.setDescription(
        [
          `${t(lang, 'set.perm.role')}: ${s.permissions.adminRoleId ? `<@&${s.permissions.adminRoleId}>` : '—'}`,
          `${t(lang, 'set.perm.modRole')}: ${s.permissions.modRoleId ? `<@&${s.permissions.modRoleId}>` : '—'}`,
          `${t(lang, 'set.perm.channels')}: ${s.permissions.allowedChannels.map((c) => `<#${c}>`).join(' ') || t(lang, 'set.perm.all')}`,
          `${t(lang, 'set.perm.msgChannel')}: ${s.permissions.messageChannelId ? `<#${s.permissions.messageChannelId}>` : t(lang, 'set.perm.msgChannel.current')}`,
          `${t(lang, 'set.perm.dm')}: ${t(lang, dmEnabled(app.db) ? 'set.perm.dm.on' : 'set.perm.dm.off')}${isOwner ? '' : ` (${t(lang, 'set.owneronly')})`}`,
          '',
          t(lang, 'set.perm.hint'),
        ].join('\n'),
      );
      comps.push(
        row(new RoleSelectMenuBuilder().setCustomId('set:adminRole').setPlaceholder(t(lang, 'set.perm.role')).setMinValues(0).setMaxValues(1)),
        row(new RoleSelectMenuBuilder().setCustomId('set:modRole').setPlaceholder(t(lang, 'set.perm.modRole')).setMinValues(0).setMaxValues(1)),
        row(new ChannelSelectMenuBuilder().setCustomId('set:channels').setPlaceholder(t(lang, 'set.perm.channels')).setChannelTypes(ChannelType.GuildText).setMinValues(0).setMaxValues(25)),
        row(new ChannelSelectMenuBuilder().setCustomId('set:msgChannel').setPlaceholder(t(lang, 'set.perm.msgChannel')).setChannelTypes(ChannelType.GuildText).setMinValues(0).setMaxValues(1)),
        row(btn('set:channels:clear', t(lang, 'set.perm.clear')), ...(isOwner ? [btn('set:dm:toggle', t(lang, dmEnabled(app.db) ? 'set.perm.dm.disable' : 'set.perm.dm.enable'))] : []), back),
      );
      break;
  }
  return { embeds: [e], components: comps };
}

function defaultPersona(lang: Lang): string {
  return readFileSync(new URL(`../../config/persona.${lang}.md`, import.meta.url), 'utf8').trim();
}

function modal(id: string, title: string, inputs: TextInputBuilder[]) {
  return new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addComponents(...inputs.map((x) => row(x)));
}
const input = (id: string, label: string, value: string, style = TextInputStyle.Short, max = 100) =>
  new TextInputBuilder().setCustomId(id).setLabel(label.slice(0, 45)).setStyle(style).setValue(value.slice(0, max)).setMaxLength(max).setRequired(true);

/** Which category view to re-render after a change, by custom id. */
const CAT_OF: Record<string, Cat> = {
  'set:ai:embed': 'ai', 'set:m:models': 'ai', 'set:ai.chatModel': 'ai', 'set:ai.gateModel': 'ai', 'set:ai.profileModel': 'ai', 'set:voice.mode': 'voice', 'set:voice.interjectLevel': 'voice', 'set:toggle:voice.bargeIn': 'voice',
  'set:toggle:voice.announce': 'voice', 'set:voice.voiceDe': 'voice', 'set:voice.voiceEn': 'voice', 'set:m:voices': 'voice',
  'set:persona:reset': 'persona', 'set:groupnote:clear': 'persona', 'set:m:persona': 'persona', 'set:language': 'language', 'set:m:tz': 'language', 'set:features': 'features',
  'set:dq.channel': 'features', 'set:m:dqtime': 'features', 'set:m:limits': 'limits', 'set:adminRole': 'permissions', 'set:modRole': 'permissions', 'set:channels': 'permissions',
  'set:channels:clear': 'permissions', 'set:msgChannel': 'permissions', 'set:dm:toggle': 'permissions',
};

/** Caller has already checked isAdmin. */
export async function handleSettingsComponent(i: MessageComponentInteraction | ModalSubmitInteraction, app: App): Promise<void> {
  const g = i.guildId;
  const id = i.customId;
  const isOwner = !!app.ownerId && i.user.id === app.ownerId;
  let s: GuildSettings = getSettings(app.db, g);
  const lang = () => getSettings(app.db, g).language;

  // Buttons that open a modal
  if (i.isButton()) {
    const L = s.language;
    if (id === 'set:ai:models')
      return void (await i.showModal(modal('set:m:models', t(L, 'set.cat.ai'), [
        input('chat', t(L, 'set.ai.chat'), s.ai.chatModel),
        input('gate', t(L, 'set.ai.gate'), s.ai.gateModel),
        input('profile', t(L, 'set.ai.profile'), s.ai.profileModel),
      ])));
    if (id === 'set:persona:edit')
      return void (await i.showModal(modal('set:m:persona', t(L, 'set.cat.persona'), [input('persona', t(L, 'set.cat.persona'), s.persona ?? defaultPersona(L), TextInputStyle.Paragraph, 4000)])));
    if (id === 'set:tz') return void (await i.showModal(modal('set:m:tz', t(L, 'set.lang.tz'), [input('tz', 'IANA (Europe/Berlin)', s.timezone, TextInputStyle.Short, 60)])));
    if (id === 'set:dq.time') return void (await i.showModal(modal('set:m:dqtime', t(L, 'set.dq.time'), [input('time', 'HH:MM', s.dailyQuestion.time, TextInputStyle.Short, 5)])));
    if (id === 'set:voice:custom')
      return void (await i.showModal(modal('set:m:voices', t(L, 'set.voice.custom'), [
        input('de', t(L, 'set.voice.voiceDe'), s.voice.voiceDe, TextInputStyle.Short, 80),
        input('en', t(L, 'set.voice.voiceEn'), s.voice.voiceEn, TextInputStyle.Short, 80),
      ])));
    if (id === 'set:limits') return void (await i.showModal(modal('set:m:limits', t(L, 'set.cat.limits'), [input('usd', 'USD / day', String(s.limits.dailyCostUsd), TextInputStyle.Short, 10)])));
  }

  let error: string | null = null;
  if (id === 'set:home' && i.isButton()) return void (await i.update(settingsHome(app, g, s.language)));
  if (id === 'set:cat' && i.isStringSelectMenu()) return void (await i.update(categoryView(app, g, i.values[0] as Cat, s.language, isOwner)));

  if (i.isStringSelectMenu()) {
    if (id === 'set:features') {
      for (const f of FEATURES) setSetting(app.db, g, `features.${f}`, i.values.includes(f));
      if (!i.values.includes('voice') && g) app.voice.leave(g); // voice off ends a running session at once
    }
    else if (id === 'set:voice.mode' || id === 'set:voice.interjectLevel' || id === 'set:language') setSetting(app.db, g, id.slice(4), i.values[0]);
    else if (AI_SELECTS.some(([x]) => x === id) && /^[\w.:/@-]{1,100}$/.test(i.values[0] ?? '')) setSetting(app.db, g, id.slice(4), i.values[0]);
    else if ((id === 'set:voice.voiceDe' || id === 'set:voice.voiceEn') && VOICE_NAME.test(i.values[0] ?? '')) setSetting(app.db, g, id.slice(4), i.values[0]);
  } else if (i.isChannelSelectMenu()) {
    if (id === 'set:dq.channel') setSetting(app.db, g, 'dailyQuestion.channelId', i.values[0] ?? null);
    if (id === 'set:channels') setSetting(app.db, g, 'permissions.allowedChannels', [...i.values]);
    if (id === 'set:msgChannel') setSetting(app.db, g, 'permissions.messageChannelId', i.values[0] ?? null);
  } else if (i.isRoleSelectMenu()) {
    setSetting(app.db, g, id === 'set:modRole' ? 'permissions.modRoleId' : 'permissions.adminRoleId', i.values[0] ?? null);
  } else if (i.isButton()) {
    if (id === 'set:toggle:voice.bargeIn') setSetting(app.db, g, 'voice.bargeIn', !s.voice.bargeIn);
    if (id === 'set:toggle:voice.announce') setSetting(app.db, g, 'voice.announce', !s.voice.announce);
    if (id === 'set:persona:reset') setSetting(app.db, g, 'persona', null);
    if (id === 'set:groupnote:clear' && g) app.memory.clearGroupNote(g);
    if (id === 'set:channels:clear') setSetting(app.db, g, 'permissions.allowedChannels', []);
    if (id === 'set:dm:toggle') {
      if (!isOwner) error = t(lang(), 'set.owneronly');
      else setDmEnabled(app.db, !dmEnabled(app.db));
    }
    if (id === 'set:ai:embed') {
      if (!isOwner) error = t(lang(), 'set.owneronly');
      else {
        await i.deferUpdate();
        const n = await app.switchEmbedder(app.embedderChoice() === 'local' ? 'api' : 'local');
        await i.followUp({ content: t(lang(), 'set.ai.reindexed', { n }), flags: 64 });
        return void (await i.editReply(categoryView(app, g, 'ai', lang(), isOwner)));
      }
    }
  } else if (i.isModalSubmit()) {
    const v = (k: string) => i.fields.getTextInputValue(k).trim();
    if (id === 'set:m:models') {
      const model = /^[\w.:/@-]{1,100}$/;
      if (![v('chat'), v('gate'), v('profile')].every((x) => model.test(x))) error = t(lang(), 'set.bad');
      else {
        setSetting(app.db, g, 'ai.chatModel', v('chat'));
        setSetting(app.db, g, 'ai.gateModel', v('gate'));
        setSetting(app.db, g, 'ai.profileModel', v('profile'));
      }
    }
    if (id === 'set:m:voices') {
      const known = await app.voice.knownVoices();
      const unknown = known ? [v('de'), v('en')].filter((x) => !known.includes(x)) : [];
      if (!fitsSlot(v('de'), 'de') || !fitsSlot(v('en'), 'en')) error = t(lang(), 'set.voice.badname');
      else if (unknown.length) {
        // suggest the voices with the same first name, e.g. Adam -> en-US-AdamMultilingualNeural
        const first = (x: string) => x.split('-')[2]?.replace(/(Multilingual)?Neural$|:.*$/, '');
        const near = known!.filter((k) => unknown.some((u) => first(k) === first(u))).slice(0, 4);
        error = t(lang(), 'set.voice.unknown', { voice: unknown.join(', '), near: near.length ? near.join(', ') : '—' });
      } else {
        setSetting(app.db, g, 'voice.voiceDe', v('de'));
        setSetting(app.db, g, 'voice.voiceEn', v('en'));
      }
    }
    if (id === 'set:m:persona') setSetting(app.db, g, 'persona', v('persona') || null);
    if (id === 'set:m:tz') {
      try {
        new Intl.DateTimeFormat('en', { timeZone: v('tz') });
        setSetting(app.db, g, 'timezone', v('tz'));
      } catch {
        error = t(lang(), 'set.bad');
      }
    }
    if (id === 'set:m:dqtime') {
      const m = v('time').match(/^(\d{1,2}):(\d{2})$/);
      if (!m || +m[1] > 23 || +m[2] > 59) error = t(lang(), 'set.bad');
      else setSetting(app.db, g, 'dailyQuestion.time', `${m[1].padStart(2, '0')}:${m[2]}`);
    }
    if (id === 'set:m:limits') {
      const n = Number(v('usd').replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 1000) error = t(lang(), 'set.bad');
      else setSetting(app.db, g, 'limits.dailyCostUsd', n);
    }
  }

  const view = categoryView(app, g, CAT_OF[id] ?? 'ai', lang(), isOwner);
  if (error) view.embeds[0].setFooter({ text: `⚠️ ${error}` });
  if (i.isModalSubmit() && i.isFromMessage()) await i.update(view);
  else if (i.isModalSubmit()) await i.reply({ ...view, flags: 64 });
  else await i.update(view);
}
