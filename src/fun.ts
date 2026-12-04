import type { App } from './app.js';
import { getMeta, setMeta } from './db/index.js';
import type { Lang } from './i18n.js';
import { getSettings } from './settings.js';

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: number; // index into options
}

export interface PollSpec {
  question: string;
  options: string[];
}

function jsonObject(s: string): any {
  return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
}

export function parseQuiz(s: string): QuizQuestion | null {
  try {
    const j = jsonObject(s);
    const options = (j.options as unknown[]).map(String).map((o) => o.slice(0, 80)).slice(0, 4);
    const answer = Number(j.answer);
    if (typeof j.question !== 'string' || options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return null;
    return { question: j.question.slice(0, 300), options, answer };
  } catch {
    return null;
  }
}

/** "Pizza; Döner, Sushi" -> options. Semicolons win over commas when present. */
export function splitOptions(s: string): string[] {
  const parts = s.includes(';') ? s.split(';') : s.split(',');
  return [...new Set(parts.map((p) => p.trim()).filter(Boolean))].slice(0, 10).map((p) => p.slice(0, 55));
}

export function parsePoll(s: string): PollSpec | null {
  try {
    const j = jsonObject(s);
    const options = splitOptions((j.options as unknown[]).map(String).join(';'));
    if (typeof j.question !== 'string' || options.length < 2) return null;
    return { question: j.question.slice(0, 300), options };
  } catch {
    return null;
  }
}

const langName = (l: Lang) => (l === 'de' ? 'German' : 'English');

export async function makeQuiz(app: App, guildId: string | null, userId: string, topic: string | null): Promise<QuizQuestion | null> {
  const s = getSettings(app.db, guildId);
  const res = await app.llm.chat(
    {
      model: s.ai.chatModel,
      json: true,
      maxTokens: 400,
      messages: [
        {
          role: 'system',
          content: `Write one fun trivia question in ${langName(s.language)}${topic ? ` about: ${topic}` : ''}. Answer with JSON {"question": string, "options": [4 short strings], "answer": index of the correct option 0-3}. Make sure exactly one option is correct.`,
        },
        { role: 'user', content: `Seed ${Math.random().toString(36).slice(2, 8)}` },
      ],
    },
    { guildId, userId, purpose: 'quiz', limitUsd: s.limits.dailyCostUsd },
  );
  return parseQuiz(res.content);
}

export function addQuizPoint(app: App, guildId: string, userId: string) {
  app.db
    .prepare('INSERT INTO quiz_scores(guild_id, user_id, points) VALUES(?, ?, 1) ON CONFLICT(guild_id, user_id) DO UPDATE SET points = points + 1')
    .run(guildId, userId);
}

export function quizTop(app: App, guildId: string, n = 5): { user_id: string; points: number }[] {
  return app.db.prepare('SELECT user_id, points FROM quiz_scores WHERE guild_id = ? ORDER BY points DESC LIMIT ?').all(guildId, n) as any[];
}

export async function pollFromSentence(app: App, guildId: string | null, userId: string, sentence: string): Promise<PollSpec | null> {
  const s = getSettings(app.db, guildId);
  const res = await app.llm.chat(
    {
      model: s.ai.chatModel,
      json: true,
      maxTokens: 300,
      messages: [
        { role: 'system', content: `Turn the request into a poll in ${langName(s.language)}. Answer with JSON {"question": string, "options": [2-10 short strings]}.` },
        { role: 'user', content: sentence },
      ],
    },
    { guildId, userId, purpose: 'poll', limitUsd: s.limits.dailyCostUsd },
  );
  return parsePoll(res.content);
}

export async function roast(app: App, guildId: string | null, userId: string, userName: string): Promise<string> {
  const s = getSettings(app.db, guildId);
  const optedIn = app.memory.isOptedIn(userId);
  const facts = optedIn ? await app.memory.searchFacts(userId, 'embarrassing habits games hobbies style', 10, guildId) : [];
  const profile = optedIn ? app.memory.getProfile(userId) : {};
  const res = await app.llm.chat(
    {
      model: s.ai.chatModel,
      maxTokens: 300,
      messages: [
        {
          role: 'system',
          content: `You are Claudius. ${userName} asked to be roasted. Write a short, funny roast (3-5 sentences) in ${langName(s.language)}. Playful, not cruel. Never touch ethnicity, religion, gender, sexuality, disability, appearance or real trauma.`,
        },
        { role: 'user', content: JSON.stringify({ name: userName, profile, facts, knowsLittle: !optedIn }) },
      ],
    },
    { guildId, userId, purpose: 'roast', limitUsd: s.limits.dailyCostUsd },
  );
  return res.content.trim();
}

export async function summarize(app: App, guildId: string | null, userId: string, lines: string[]): Promise<string> {
  const s = getSettings(app.db, guildId);
  const res = await app.llm.chat(
    {
      model: s.ai.chatModel,
      maxTokens: 600,
      messages: [
        { role: 'system', content: `Summarize this Discord chat in ${langName(s.language)} as 3-8 short bullet points: topics, decisions, open questions. Use the names shown.` },
        { role: 'user', content: lines.join('\n').slice(-12000) },
      ],
    },
    { guildId, userId, purpose: 'summary', limitUsd: s.limits.dailyCostUsd },
  );
  return res.content.trim();
}

/** Local "HH:MM" and "YYYY-MM-DD" of an instant in a time zone. */
export function localClock(now: Date, timeZone: string): { hm: string; day: string } {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const [day, hm] = f.format(now).split(' ');
  return { hm, day };
}

/**
 * Returns the guilds whose daily question is due now, and marks them sent for today.
 * Due = feature on, channel set, local time >= configured time, not yet sent today.
 */
export function dueDailyQuestions(app: App, now = new Date()): { guildId: string; channelId: string }[] {
  const rows = app.db.prepare("SELECT guild_id FROM guild_settings WHERE guild_id != 'dm'").all() as { guild_id: string }[];
  const due = [];
  for (const { guild_id } of rows) {
    const s = getSettings(app.db, guild_id);
    if (!s.features.dailyQuestion || !s.dailyQuestion.channelId) continue;
    const { hm, day } = localClock(now, s.timezone);
    if (hm < s.dailyQuestion.time.padStart(5, '0') || getMeta(app.db, `daily:${guild_id}`) === day) continue;
    setMeta(app.db, `daily:${guild_id}`, day);
    due.push({ guildId: guild_id, channelId: s.dailyQuestion.channelId });
  }
  return due;
}

export async function dailyQuestion(app: App, guildId: string): Promise<string> {
  const s = getSettings(app.db, guildId);
  const res = await app.llm.chat(
    {
      model: s.ai.chatModel,
      maxTokens: 200,
      messages: [
        { role: 'system', content: `You are Claudius. Post today's "question of the day" for a group of friends on Discord, in ${langName(s.language)}: one fun, open question that starts a conversation, or a surprising fun fact followed by a question. One or two sentences.` },
        { role: 'user', content: `Date: ${localClock(new Date(), s.timezone).day}.` }, // no group note: this is posted publicly
      ],
    },
    { guildId, purpose: 'daily', limitUsd: s.limits.dailyCostUsd },
  );
  return res.content.trim();
}
