/** A server member as the messenger sees it: id plus the names people call them by. */
export interface MemberRef {
  id: string;
  names: string[];
}

export interface Messenger {
  /** user: a name as spoken or typed; channel: a text channel name, or none for the default. Returns what happened, for the model. */
  send(user: string, text: string, channel?: string): Promise<string>;
}

/** A text channel the requester can see and Claudius can write in. */
export interface ChannelRef {
  id: string;
  name: string;
}

export const MESSAGES_PER_HOUR = 5;
const HOUR = 3_600_000;
const sentBy = new Map<string, number[]>(); // guild:requester -> send times, RAM only

export const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/** Exact name first, then a name that starts with or contains it (3+ letters). Several hits: ambiguous. */
export function findMember(members: MemberRef[], query: string): MemberRef | MemberRef[] | null {
  const q = norm(query.replace(/^@/, ''));
  if (!q) return null;
  const exact = members.filter((m) => m.names.some((n) => norm(n) === q));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return exact;
  if (q.length < 3) return null;
  const near = members.filter((m) => m.names.some((n) => norm(n).includes(q)));
  return near.length === 1 ? near[0] : near.length ? near : null;
}

/** Edit distance, for names Whisper or a typo got slightly wrong. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Up to 3 members whose name is close to the query ("Benn" -> "Ben"), best first, for the model to offer. */
export function similarMembers(members: MemberRef[], query: string): MemberRef[] {
  const q = norm(query.replace(/^@/, ''));
  if (q.length < 2) return [];
  const score = (m: MemberRef) => Math.min(...m.names.map((n) => distance(q, norm(n).slice(0, q.length + 2))));
  return members
    .map((m) => ({ m, d: score(m) }))
    .filter((x) => x.d <= Math.max(1, Math.floor(q.length * 0.4))) // Whisper often gets two letters of a name wrong
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.m);
}

/**
 * Lets Claudius ping one server member with a short message, on someone's request. No sender is shown (the owner's
 * choice); the server log records who asked whom (ids only), and a per-person hourly limit stops spam through the bot.
 */
export function makeMessenger(o: {
  guildId: string;
  requesterId: string;
  banned: boolean;
  members: () => MemberRef[];
  /** Text channels the requester can see and Claudius can write in. */
  channels: () => ChannelRef[];
  /** The server's default channel for these messages (/settings), if set. */
  defaultChannelId: string | null;
  /** Where the request came from: the voice channel's chat or the text channel. */
  currentChannelId: string;
  post: (channelId: string, text: string, mentionUserId: string) => Promise<void>;
  now?: () => number;
  /** Whether a member is in the voice channel Claudius is in; then a message between two of them is said there, not posted. */
  inMyVoice?: (userId: string) => boolean;
}): Messenger {
  return {
    async send(user, text, channel) {
      if (o.banned) return 'Not allowed for this user.';
      const near = findMember(o.members(), user);
      if (near && !Array.isArray(near) && o.inMyVoice?.(o.requesterId) && o.inMyVoice(near.id))
        return `${near.names[0]} is in this voice channel with you, so nothing was posted. Say it to ${near.names[0]} out loud in your reply, addressed to them: ${text.slice(0, 300)}`;
      const visible = o.channels();
      // only normal text channels: a named one, else the default from /settings, else where the request came from
      let channelId: string | undefined = [o.defaultChannelId, o.currentChannelId].find((id) => id && visible.some((c) => c.id === id)) ?? undefined;
      if (channel) {
        const q = norm(channel.replace(/^#/, ''));
        const named = visible.find((c) => norm(c.name) === q) ?? (q.length >= 3 ? visible.find((c) => norm(c.name).includes(q)) : undefined);
        if (!named) return `No text channel called "${channel}" that this user can see.`;
        channelId = named.id;
      }
      if (!channelId) return 'No normal text channel to post in: name one, or set a default channel in /settings, Permissions.';
      const hit = findMember(o.members(), user);
      if (!hit) {
        const close = similarMembers(o.members(), user);
        return close.length
          ? `No server member called "${user}". Close names: ${close.map((m) => m.names.join(' / ')).join('; ')}. If one clearly fits, send it to that one; otherwise ask which one.`
          : `No server member called "${user}".`;
      }
      if (Array.isArray(hit)) return `Several members match "${user}": ${hit.map((m) => m.names[0]).join(', ')}. Ask which one.`;
      const now = (o.now ?? Date.now)();
      const key = `${o.guildId}:${o.requesterId}`;
      const recent = (sentBy.get(key) ?? []).filter((t) => now - t < HOUR);
      if (recent.length >= MESSAGES_PER_HOUR) return `Limit reached: at most ${MESSAGES_PER_HOUR} messages per hour per person.`;
      // no mass pings and no extra mentions smuggled into the text
      const body = text.replace(/@(everyone|here)/gi, '$1').replace(/<@[!&]?\d+>/g, '').trim().slice(0, 300);
      if (!body) return 'The message is empty.';
      await o.post(channelId, `<@${hit.id}> ${body}`, hit.id);
      sentBy.set(key, [...recent, now]);
      console.log(`message_user: ${o.requesterId} -> ${hit.id} in guild ${o.guildId}`);
      return `Sent to ${hit.names[0]} in <#${channelId}>.`;
    },
  };
}
