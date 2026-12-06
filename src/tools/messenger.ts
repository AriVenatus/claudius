/** A server member as the messenger sees it: id plus the names people call them by. */
export interface MemberRef {
  id: string;
  names: string[];
}

export interface Messenger {
  /** user: a name as spoken or typed. Returns what happened, in plain English for the model. */
  send(user: string, text: string): Promise<string>;
}

export const MESSAGES_PER_HOUR = 5;
const HOUR = 3_600_000;
const sentBy = new Map<string, number[]>(); // guild:requester -> send times, RAM only

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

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

/**
 * Lets Claudius ping one server member with a short message, on someone's request. No sender is shown (the owner's
 * choice); the server log records who asked whom (ids only), and a per-person hourly limit stops spam through the bot.
 */
export function makeMessenger(o: {
  guildId: string;
  requesterId: string;
  banned: boolean;
  members: () => MemberRef[];
  post: (text: string, mentionUserId: string) => Promise<void>;
  now?: () => number;
}): Messenger {
  return {
    async send(user, text) {
      if (o.banned) return 'Not allowed for this user.';
      const hit = findMember(o.members(), user);
      if (!hit) return `No server member called "${user}".`;
      if (Array.isArray(hit)) return `Several members match "${user}": ${hit.map((m) => m.names[0]).join(', ')}. Ask which one.`;
      const now = (o.now ?? Date.now)();
      const key = `${o.guildId}:${o.requesterId}`;
      const recent = (sentBy.get(key) ?? []).filter((t) => now - t < HOUR);
      if (recent.length >= MESSAGES_PER_HOUR) return `Limit reached: at most ${MESSAGES_PER_HOUR} messages per hour per person.`;
      // no mass pings and no extra mentions smuggled into the text
      const body = text.replace(/@(everyone|here)/gi, '$1').replace(/<@[!&]?\d+>/g, '').trim().slice(0, 300);
      if (!body) return 'The message is empty.';
      await o.post(`<@${hit.id}> ${body}`, hit.id);
      sentBy.set(key, [...recent, now]);
      console.log(`message_user: ${o.requesterId} -> ${hit.id} in guild ${o.guildId}`);
      return `Sent to ${hit.names[0]}.`;
    },
  };
}
