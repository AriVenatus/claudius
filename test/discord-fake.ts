/** Minimal stand-in for a discord.js interaction: only what the handlers touch. */
export function fakeInteraction(o: {
  kind: 'command' | 'select' | 'modal' | 'button';
  userId: string;
  manageGuild?: boolean;
  roles?: string[];
  commandName?: string;
  sub?: string;
  options?: Record<string, unknown>;
  customId?: string;
  values?: string[];
  fields?: Record<string, string>;
  channelId?: string;
  guildMembers?: string[];
}) {
  const replies: any[] = [];
  const opt = (k: string) => o.options?.[k] ?? null;
  const i: any = {
    guildId: 'g1',
    guild: { members: { fetch: async (id: string) => ((o.guildMembers ?? [o.userId, 'victim', 'x', 'u']).includes(id) ? { id } : Promise.reject(new Error('Unknown Member'))) } },
    channelId: o.channelId ?? 'c1',
    channel: { isThread: () => false },
    user: { id: o.userId, username: o.userId, displayName: o.userId },
    member: { roles: { cache: new Map((o.roles ?? []).map((r) => [r, {}])) } },
    memberPermissions: { has: () => !!o.manageGuild },
    commandName: o.commandName,
    customId: o.customId ?? '',
    values: o.values ?? [],
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => o.sub,
      getUser: (k: string) => opt(k),
      getString: (k: string) => opt(k),
      getInteger: (k: string) => opt(k),
    },
    isChatInputCommand: () => o.kind === 'command',
    isMessageComponent: () => o.kind === 'select' || o.kind === 'button',
    isModalSubmit: () => o.kind === 'modal',
    isButton: () => o.kind === 'button',
    isStringSelectMenu: () => o.kind === 'select',
    isChannelSelectMenu: () => false,
    isRoleSelectMenu: () => false,
    isRepliable: () => true,
    isFromMessage: () => true,
    fields: { getTextInputValue: (k: string) => o.fields?.[k] ?? '' },
    showModal: async (m: any) => void replies.push({ modal: m }),
    reply: async (r: any) => void replies.push(r),
    update: async (r: any) => void replies.push(r),
    deferReply: async () => void (i.deferred = true),
    editReply: async (r: any) => void replies.push(r),
  };
  return { i, replies };
}

