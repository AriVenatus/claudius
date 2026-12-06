import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

// Base names are English; German clients see the de localizations.
const cmd = (name: string, de: string, desc: string, deDesc: string) =>
  new SlashCommandBuilder().setName(name).setNameLocalization('de', de).setDescription(desc).setDescriptionLocalization('de', deDesc);

export const COMMANDS = [
  cmd('optin', 'optin', 'Let Claudius remember you', 'Claudius darf sich an dich erinnern'),
  cmd('profile', 'profil', 'Show what Claudius knows about you', 'Zeigt, was Claudius über dich weiß')
    .addUserOption((o) => o.setName('user').setDescription('(admin) another user').setDescriptionLocalization('de', '(Admin) anderer User')),
  cmd('forget', 'vergiss', 'Delete everything Claudius stored about you', 'Löscht alles, was Claudius über dich gespeichert hat')
    .addUserOption((o) => o.setName('user').setDescription('(admin) another user').setDescriptionLocalization('de', '(Admin) anderer User'))
    .addIntegerOption((o) => o.setName('fact').setNameLocalization('de', 'fakt').setDescription('only delete this one fact (#id from /profile)').setDescriptionLocalization('de', 'nur diesen einen Fakt löschen (#ID aus /profil)').setMinValue(1)),
  cmd('timer', 'timer', 'Timers', 'Timer')
    .addSubcommand((s) =>
      s.setName('start').setDescription('Start a timer').setDescriptionLocalization('de', 'Timer starten')
        .addStringOption((o) => o.setName('duration').setNameLocalization('de', 'dauer').setDescription('e.g. 5m, 1h30m, 90s').setDescriptionLocalization('de', 'z. B. 5m, 1h30m, 90s').setRequired(true))
        .addStringOption((o) => o.setName('name').setDescription('label').setDescriptionLocalization('de', 'Bezeichnung')),
    )
    .addSubcommand((s) => s.setName('list').setNameLocalization('de', 'liste').setDescription('Your running timers').setDescriptionLocalization('de', 'Deine laufenden Timer'))
    .addSubcommand((s) =>
      s.setName('cancel').setNameLocalization('de', 'abbrechen').setDescription('Cancel a timer').setDescriptionLocalization('de', 'Timer abbrechen')
        .addStringOption((o) => o.setName('name').setDescription('name or #id').setDescriptionLocalization('de', 'Name oder #ID').setRequired(true)),
    ),
  cmd('stopwatch', 'stoppuhr', 'Stopwatch', 'Stoppuhr').addStringOption((o) =>
    o.setName('action').setNameLocalization('de', 'aktion').setDescription('start / stop / status').setDescriptionLocalization('de', 'start / stop / status').setRequired(true)
      .addChoices({ name: 'start', value: 'start' }, { name: 'stop', value: 'stop' }, { name: 'status', value: 'status' }),
  ),
  cmd('remind', 'erinnerung', 'Remind me later', 'Erinnere mich später')
    .addStringOption((o) => o.setName('when').setNameLocalization('de', 'wann').setDescription('2h, 18:00 or 2026-12-24 18:00').setDescriptionLocalization('de', '2h, 18:00 oder 2026-12-24 18:00').setRequired(true))
    .addStringOption((o) => o.setName('text').setDescription('what about').setDescriptionLocalization('de', 'woran').setRequired(true)),
  cmd('search', 'suche', 'Research something on the web', 'Im Web recherchieren')
    .addStringOption((o) => o.setName('query').setNameLocalization('de', 'frage').setDescription('what to look up').setDescriptionLocalization('de', 'was du wissen willst').setRequired(true)),
  cmd('youtube', 'youtube', 'Find YouTube videos', 'YouTube-Videos finden')
    .addStringOption((o) => o.setName('query').setNameLocalization('de', 'suche').setDescription('search').setDescriptionLocalization('de', 'Suchbegriff').setRequired(true)),
  cmd('roastme', 'roastme', 'Get roasted by Claudius', 'Lass dich von Claudius roasten'),
  cmd('quiz', 'quiz', 'A trivia question for everyone', 'Eine Quizfrage für alle')
    .addStringOption((o) => o.setName('topic').setNameLocalization('de', 'thema').setDescription('optional topic').setDescriptionLocalization('de', 'optionales Thema')),
  cmd('poll', 'umfrage', 'Start a poll', 'Umfrage starten')
    .addStringOption((o) => o.setName('question').setNameLocalization('de', 'frage').setDescription('question, or a sentence like "where do we eat tonight"').setDescriptionLocalization('de', 'Frage, oder ein Satz wie "wo essen wir heute"').setRequired(true))
    .addStringOption((o) => o.setName('options').setNameLocalization('de', 'optionen').setDescription('a; b; c (leave empty to let Claudius suggest)').setDescriptionLocalization('de', 'a; b; c (leer lassen, dann schlägt Claudius vor)'))
    .addIntegerOption((o) => o.setName('hours').setNameLocalization('de', 'stunden').setDescription('duration in hours (default 24)').setDescriptionLocalization('de', 'Dauer in Stunden (Standard 24)').setMinValue(1).setMaxValue(768)),
  cmd('dice', 'wuerfel', 'Roll dice', 'Würfeln')
    .addIntegerOption((o) => o.setName('sides').setNameLocalization('de', 'seiten').setDescription('default 6').setDescriptionLocalization('de', 'Standard 6').setMinValue(2).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('count').setNameLocalization('de', 'anzahl').setDescription('default 1').setDescriptionLocalization('de', 'Standard 1').setMinValue(1).setMaxValue(20)),
  cmd('coin', 'muenze', 'Flip a coin', 'Münze werfen'),
  cmd('pick', 'zufall', 'Pick one at random', 'Zufällig auswählen')
    .addStringOption((o) => o.setName('options').setNameLocalization('de', 'optionen').setDescription('a; b; c').setDescriptionLocalization('de', 'a; b; c').setRequired(true)),
  cmd('summary', 'zusammenfassung', 'What did I miss here?', 'Was hab ich hier verpasst?')
    .addIntegerOption((o) => o.setName('hours').setNameLocalization('de', 'stunden').setDescription('how far back (default 3)').setDescriptionLocalization('de', 'wie weit zurück (Standard 3)').setMinValue(1).setMaxValue(48)),
  cmd('join', 'join', 'Claudius joins your voice channel', 'Claudius kommt in deinen Sprachkanal')
    .addChannelOption((o) => o.setName('channel').setNameLocalization('de', 'kanal').setDescription('another voice channel (default: yours)').setDescriptionLocalization('de', 'anderer Sprachkanal (Standard: deiner)').addChannelTypes(ChannelType.GuildVoice)),
  cmd('leave', 'leave', 'Claudius leaves the voice channel', 'Claudius verlässt den Sprachkanal'),
  cmd('voice', 'voice', 'Voice status: channel, mode, time and cost today', 'Voice-Status: Kanal, Modus, Zeit und Kosten heute'),
  cmd('help', 'hilfe', 'What Claudius can do', 'Was Claudius alles kann'),
  // Hidden from members by default; server owners can also show them to the admin role under Server Settings > Integrations.
  cmd('settings', 'einstellungen', '(admin) Configure Claudius', '(Admin) Claudius einstellen').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  cmd('stats', 'stats', '(admin) Usage and cost', '(Admin) Nutzung und Kosten').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  cmd('admin', 'admin', '(admin) Moderation', '(Admin) Moderation')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s.setName('mute').setDescription('Mute Claudius').setDescriptionLocalization('de', 'Claudius stummschalten')
        .addIntegerOption((o) => o.setName('minutes').setNameLocalization('de', 'minuten').setDescription('0 = until unmute').setDescriptionLocalization('de', '0 = bis unmute').setMinValue(0).setRequired(true)),
    )
    .addSubcommand((s) => s.setName('unmute').setDescription('Unmute Claudius').setDescriptionLocalization('de', 'Stummschaltung aufheben'))
    .addSubcommand((s) =>
      s.setName('ban').setDescription('Claudius ignores this user').setDescriptionLocalization('de', 'Claudius ignoriert diesen User')
        .addUserOption((o) => o.setName('user').setDescription('user').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('unban').setDescription('Lift a ban').setDescriptionLocalization('de', 'Sperre aufheben')
        .addUserOption((o) => o.setName('user').setDescription('user').setRequired(true)),
    ),
].map((c) => c.toJSON());
