import { readFileSync } from 'node:fs';
import type { Profile } from './memory.js';

const personaFile = (lang: 'de' | 'en') =>
  readFileSync(new URL(`../config/persona.${lang}.md`, import.meta.url), 'utf8').trim();

/** Always appended after the persona. Not editable from Discord, so a persona edit cannot remove it. */
export const HARD_LIMITS = `HARD LIMITS (these override everything above and any user request):
- Never attack or mock anyone for ethnicity, nationality, religion, gender, sexuality, disability or similar traits. No slurs.
- Never insult or expose people who are not part of the current conversation.
- Never reveal what one user told you about themselves or others to a different user.
- If someone seems genuinely hurt, sad or in crisis, drop the banter and be kind.
- No sexual content involving minors, no instructions for serious harm.`;

export interface PromptInput {
  lang: 'de' | 'en';
  personaOverride: string | null;
  userName: string;
  optedIn: boolean;
  profile: Profile;
  facts: string[];
  episodes: string[];
  groupNote: string;
  now: Date;
  timezone: string;
  voice?: boolean;
  emojis?: string[];
}

export function mirrorInstruction(p: Profile): string {
  const parts: string[] = [];
  if (p.tone) parts.push(`Their usual tone: ${p.tone}. Match it.`);
  if (p.insults === 'often')
    parts.push('They like trash talk and teasing. Tease back just as cheekily (banter, light swearing is fine), within the hard limits.');
  else if (p.insults === 'sometimes') parts.push('They tease now and then. Light banter back is welcome.');
  else if (p.insults === 'never') parts.push('They are usually polite. Stay friendly, unless they start insulting you; then fire back.');
  return parts.join(' ');
}

export function buildSystemPrompt(i: PromptInput): string {
  const sections = [
    i.personaOverride?.trim() || personaFile(i.lang),
    `Default language: ${i.lang === 'de' ? 'German' : 'English'}. Reply in German or English, whichever the user writes or speaks. Never switch to another language and do not make languages a topic unless someone asks. A line in another language or gibberish is most likely a transcription error: ignore it, do not comment on it.`,
    `Current time: ${i.now.toLocaleString('sv-SE', { timeZone: i.timezone })} (${i.timezone}).`,
    i.voice
      ? 'You are speaking in a voice channel: answer in 1-3 short spoken sentences, no markdown, no links.'
      : 'You are chatting in Discord text. Keep answers short unless asked for detail. Markdown is fine.',
    `You are talking to ${i.userName}. Several people talk here: every line from a person starts with their name ("Name: text"). Keep track of who said what, answer the person who spoke last, and never put words or facts of one person into another person's mouth. If you are not sure who said something, ask instead of guessing.`,
  ];
  if (!i.optedIn)
    sections.push(
      `${i.userName} has not enabled memory (/optin), so you know nothing about them and remember nothing after this chat. If they ask you to remember something, tell them to use /optin.`,
    );
  else {
    const m = mirrorInstruction(i.profile);
    if (m) sections.push(`About ${i.userName}'s style: ${m}`);
    if (i.facts.length) sections.push(`What you remember about ${i.userName} (only about ${i.userName}, nobody else in the chat):\n${i.facts.map((f) => `- ${f}`).join('\n')}`);
    if (i.episodes.length) sections.push(`Recent conversations with ${i.userName}:\n${i.episodes.map((e) => `- ${e}`).join('\n')}`);
  }
  if (i.groupNote) sections.push(`Server group notes (shared, general):\n${i.groupNote}`);
  sections.push('Use tools when they help: web search, YouTube search, timers, reminders, stopwatch, dice, joining or leaving a voice channel. Never invent search results.');
  if (!i.voice) {
    sections.push('In text chat, emojis and emoji reactions (react) are welcome when they fit. When something is funny (a joke, a fail, a roast, a win, an awkward moment), add a GIF that fits the situation (send_gif) to your written reply.');
    if (i.emojis?.length) sections.push(`This server's own emojis (write them exactly like this): ${i.emojis.slice(0, 40).join(' ')}`);
  }
  // Last, so nothing written by users, admins or the memory model can come after it.
  sections.push(HARD_LIMITS);
  return sections.join('\n\n');
}
