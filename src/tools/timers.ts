import type { DB } from '../db/index.js';

export interface TimerRow {
  id: number;
  kind: 'timer' | 'reminder' | 'stopwatch';
  user_id: string;
  guild_id: string | null;
  channel_id: string;
  name: string;
  started_at: number;
  fires_at: number | null;
  state: 'pending' | 'done' | 'cancelled';
}

/** A timer request the user can fix: wrong time or too many timers. */
export class TimerError extends Error {
  constructor(public reason: 'range' | 'limit') {
    super(reason === 'range' ? 'time out of range' : 'too many pending timers');
  }
}

export type FireHandler = (t: TimerRow) => void | Promise<void>;

const MAX_MS = 366 * 24 * 3600 * 1000;
const MAX_PENDING_PER_USER = 25;

// Longest spellings first, so "min" is not read as "m" + "in". German and English words.
const UNITS: [RegExp, number][] = [
  [/^(?:tage?n?|days?|d)/, 86400],
  [/^(?:stunden?|std|hours?|hrs?|h)/, 3600],
  [/^(?:minuten?|mins?|m)/, 60],
  [/^(?:sekunden?|sek|secs?|seconds?|s)/, 1],
];

/** "5m", "5 min", "1h30m", "1,5h", "90s", "2 Stunden", "10" (= minutes) -> milliseconds, or null. */
export function parseDuration(s: string): number | null {
  let t = s.trim().toLowerCase().replace(/\s+/g, '').replace(/(\d),(\d)/g, '$1.$2').replace(/^(\d+)h(\d{1,2})$/, '$1h$2m');
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) > 0 ? Math.round(Number(t) * 60_000) : null;
  let ms = 0;
  while (t) {
    const num = t.match(/^\d+(\.\d+)?/);
    if (!num) return null;
    t = t.slice(num[0].length);
    const unit = UNITS.find(([re]) => re.test(t));
    if (!unit) return null;
    t = t.slice(t.match(unit[0])![0].length);
    ms += Number(num[0]) * unit[1] * 1000;
  }
  return ms > 0 ? Math.round(ms) : null;
}

/** Offset of a time zone at a given instant, in ms (e.g. +3600000 for Berlin in winter). */
function tzOffset(at: Date, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * When a reminder should fire, as epoch ms in the given zone, or null:
 * a duration ("2h", "in 5 Minuten"), or an optional day and a time:
 * "18:00", "18 Uhr", "6pm", "morgen 18:00", "übermorgen 9 Uhr", "24.12. 18:00", "24.12.2026 18:00", "2026-12-24 18:00".
 * A time without a day means its next occurrence; "24.12." without a year means the next 24 December.
 */
const WEEKDAYS = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function parseWhen(s: string, timeZone: string, now = Date.now()): number | null {
  let text = s.trim().toLowerCase().replace(/^in\s+/, '').replace(/\s+/g, ' ');
  // "20.30" and "18.30 Uhr" are clock times in German, not 20.3 minutes
  text = text.replace(/(^|\s)(\d{1,2})\.(\d{2})(\s*uhr)?$/, '$1$2:$3');
  const wd = text.match(/^(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+(.*)$/);
  const d = wd ? null : parseDuration(text);
  if (d !== null) return now + d;
  if (wd) {
    // next such weekday (today counts if the time is still ahead)
    const target = WEEKDAYS.indexOf(wd[1]) % 7;
    const local = new Date(now + tzOffset(new Date(now), timeZone));
    for (let add = 0; add <= 7; add++) {
      if ((local.getUTCDay() + add) % 7 !== target) continue;
      const r = parseWhen(`${add === 0 ? 'heute' : ''} ${wd[2]}`.trim(), timeZone, now);
      if (add === 0 && r !== null && r > now && r - now < 86400_000) return r;
      if (add === 0) continue;
      const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + add));
      return parseWhen(`${day.getUTCDate()}.${day.getUTCMonth() + 1}.${day.getUTCFullYear()} ${wd[2]}`, timeZone, now);
    }
  }
  const m = text.match(
    /^(?:(heute|today|morgen|tomorrow|übermorgen|uebermorgen)|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4})?)?\s*(?:um |at )?(\d{1,2})(?::(\d{2}))?\s*(uhr|am|pm)?$/,
  );
  if (!m || (m[9] === undefined && !m[10])) return null; // a bare number is not a time
  let hour = +m[8];
  const minute = m[9] ? +m[9] : 0;
  const suffix = m[10];
  if ((suffix === 'am' || suffix === 'pm') && (hour < 1 || hour > 12)) return null;
  if (suffix === 'pm' && hour < 12) hour += 12;
  if (suffix === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const local = new Date(now + tzOffset(new Date(now), timeZone));
  const today = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
  // strict: an explicit date like 30.02. must exist; relative days ("morgen" on the 31st) may carry over
  const at = (y: number, mo: number, da: number, strict = true) => {
    const wall = Date.UTC(y, mo, da, hour, minute);
    if (strict && new Date(wall).getUTCDate() !== da) return null;
    return wall - tzOffset(new Date(wall), timeZone);
  };
  const shift = { heute: 0, today: 0, morgen: 1, tomorrow: 1, übermorgen: 2, uebermorgen: 2 } as Record<string, number>;
  if (m[1]) return at(today[0], today[1], today[2] + shift[m[1]], false);
  if (m[2]) return at(+m[2], +m[3] - 1, +m[4]);
  if (m[5]) {
    const first = at(m[7] ? +m[7] : today[0], +m[6] - 1, +m[5]);
    if (first === null || m[7] || first > now) return first;
    return at(today[0] + 1, +m[6] - 1, +m[5]);
  }
  const t = at(today[0], today[1], today[2])!;
  return t > now ? t : at(today[0], today[1], today[2] + 1, false);
}

export function formatMs(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h && `${h}h`, m && `${m}m`, (sec || (!h && !m)) && `${sec}s`].filter(Boolean).join(' ');
}

export class Timers {
  private interval?: NodeJS.Timeout;
  constructor(
    private db: DB,
    private onFire: FireHandler,
  ) {}

  create(kind: 'timer' | 'reminder', userId: string, guildId: string | null, channelId: string, name: string, firesAt: number, now = Date.now()): TimerRow {
    if (firesAt <= now || firesAt - now > MAX_MS) throw new TimerError('range');
    const pending = (this.db.prepare("SELECT COUNT(*) AS n FROM timers WHERE user_id = ? AND state = 'pending'").get(userId) as { n: number }).n;
    if (pending >= MAX_PENDING_PER_USER) throw new TimerError('limit');
    const r = this.db
      .prepare('INSERT INTO timers(kind, user_id, guild_id, channel_id, name, started_at, fires_at) VALUES(?,?,?,?,?,?,?)')
      .run(kind, userId, guildId, channelId, name.slice(0, 200), now, firesAt);
    return this.get(Number(r.lastInsertRowid))!;
  }

  get(id: number): TimerRow | undefined {
    return this.db.prepare('SELECT * FROM timers WHERE id = ?').get(id) as TimerRow | undefined;
  }

  list(userId: string): TimerRow[] {
    return this.db.prepare("SELECT * FROM timers WHERE user_id = ? AND state = 'pending' ORDER BY fires_at").all(userId) as TimerRow[];
  }

  /** Cancel by name (case-insensitive) or id. Returns how many were cancelled. */
  cancel(userId: string, nameOrId: string): number {
    return this.db
      .prepare("UPDATE timers SET state = 'cancelled' WHERE user_id = ? AND state = 'pending' AND kind != 'stopwatch' AND (lower(name) = lower(?) OR CAST(id AS TEXT) = ?)")
      .run(userId, nameOrId, nameOrId).changes;
  }

  stopwatchStart(userId: string, guildId: string | null, channelId: string, now = Date.now()): 'started' | 'running' {
    if (this.stopwatch(userId)) return 'running';
    this.db.prepare("INSERT INTO timers(kind, user_id, guild_id, channel_id, name, started_at) VALUES('stopwatch',?,?,?,'stopwatch',?)").run(userId, guildId, channelId, now);
    return 'started';
  }

  stopwatch(userId: string): TimerRow | undefined {
    return this.db.prepare("SELECT * FROM timers WHERE user_id = ? AND kind = 'stopwatch' AND state = 'pending'").get(userId) as TimerRow | undefined;
  }

  /** Stops the running stopwatch and returns elapsed ms, or null if none runs. */
  stopwatchStop(userId: string, now = Date.now()): number | null {
    const sw = this.stopwatch(userId);
    if (!sw) return null;
    this.db.prepare("UPDATE timers SET state = 'done', fires_at = ? WHERE id = ?").run(now, sw.id);
    return now - sw.started_at;
  }

  /** Mark every due timer done and return them. The UPDATE ... WHERE state='pending' is the once-guard. */
  claimDue(now = Date.now()): TimerRow[] {
    const due = this.db
      .prepare("SELECT * FROM timers WHERE state = 'pending' AND kind != 'stopwatch' AND fires_at <= ? ORDER BY fires_at")
      .all(now) as TimerRow[];
    return due.filter((t) => this.db.prepare("UPDATE timers SET state = 'done' WHERE id = ? AND state = 'pending'").run(t.id).changes === 1);
  }

  /** Fire every due timer exactly once. */
  async tick(now = Date.now()): Promise<number> {
    const claimed = this.claimDue(now);
    for (const t of claimed) {
      try {
        await this.onFire(t);
      } catch (e) {
        console.error('timer notify failed, retrying in a minute', t.id, e);
        this.retry(t, now);
      }
    }
    return claimed.length;
  }

  private retries = new Map<number, number>();

  /** Put a timer whose notification failed back in the queue, up to 10 tries a minute apart. */
  private retry(t: TimerRow, now: number) {
    const n = (this.retries.get(t.id) ?? 0) + 1;
    if (n > 10) return void this.retries.delete(t.id);
    this.retries.set(t.id, n);
    this.db.prepare("UPDATE timers SET state = 'pending', fires_at = ? WHERE id = ? AND state = 'done'").run(now + 60_000, t.id);
  }

  start(intervalMs = 1000) {
    this.interval = setInterval(() => void this.tick(), intervalMs);
    void this.tick();
  }

  stop() {
    clearInterval(this.interval);
  }
}
