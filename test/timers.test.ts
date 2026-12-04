import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db/index.js';
import { formatMs, parseDuration, parseWhen, Timers, type TimerRow } from '../src/tools/timers.js';

describe('parsing', () => {
  it('durations', () => {
    expect(parseDuration('5m')).toBe(300_000);
    expect(parseDuration('1h30m')).toBe(5_400_000);
    expect(parseDuration('90s')).toBe(90_000);
    expect(parseDuration('10')).toBe(600_000);
    expect(parseDuration('2 std')).toBe(7_200_000);
    expect(parseDuration('5x')).toBeNull();
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('0m')).toBeNull();
    // round-1 F4: spaces, long units, German words, decimals
    expect(parseDuration('5 min')).toBe(300_000);
    expect(parseDuration('5mins')).toBe(300_000);
    expect(parseDuration('5 Minuten')).toBe(300_000);
    expect(parseDuration('30sek')).toBe(30_000);
    expect(parseDuration('30 Sekunden')).toBe(30_000);
    expect(parseDuration('1 Stunde')).toBe(3_600_000);
    expect(parseDuration('1,5h')).toBe(5_400_000);
    expect(parseDuration('2 Tage')).toBe(172_800_000);
    expect(parseDuration('1h 30min')).toBe(5_400_000);
    expect(parseDuration('5 äpfel')).toBeNull();
    expect(parseDuration('m5')).toBeNull();
  });

  it('wall-clock times in a time zone, worked out by hand', () => {
    // 2026-12-05 10:00 UTC = 11:00 in Berlin (UTC+1 in winter)
    const now = Date.UTC(2026, 11, 5, 10, 0);
    expect(parseWhen('18:00', 'Europe/Berlin', now)).toBe(Date.UTC(2026, 11, 5, 17, 0));
    // 09:00 already passed today in Berlin -> tomorrow 08:00 UTC
    expect(parseWhen('09:00', 'Europe/Berlin', now)).toBe(Date.UTC(2026, 11, 6, 8, 0));
    // summer time: 2026-07-01 18:00 Berlin = 16:00 UTC
    expect(parseWhen('2026-07-01 18:00', 'Europe/Berlin', now)).toBe(Date.UTC(2026, 6, 1, 16, 0));
    expect(parseWhen('2h', 'Europe/Berlin', now)).toBe(now + 7_200_000);
    expect(parseWhen('25:00', 'Europe/Berlin', now)).toBeNull();
    expect(parseWhen('morgen', 'Europe/Berlin', now)).toBeNull();
    expect(parseWhen('2027-02-30 18:00', 'Europe/Berlin', now)).toBeNull(); // F11: no roll-over to March
    // round-2 F5: German and English ways of writing a time, worked out by hand (Berlin = UTC+1 in December)
    const at = (x: string) => new Date(parseWhen(x, 'Europe/Berlin', now)!).toISOString();
    expect(at('18 Uhr')).toBe('2026-12-05T17:00:00.000Z');
    expect(at('6pm')).toBe('2026-12-05T17:00:00.000Z');
    expect(at('morgen 18:00')).toBe('2026-12-06T17:00:00.000Z');
    expect(at('übermorgen 9 uhr')).toBe('2026-12-07T08:00:00.000Z');
    expect(at('24.12. 18:00')).toBe('2026-12-24T17:00:00.000Z');
    expect(at('01.12. 10:00')).toBe('2027-12-01T09:00:00.000Z'); // already passed this year
    expect(at('in 5 Minuten')).toBe('2026-12-05T10:05:00.000Z');
    expect(parseWhen('30.02. 10:00', 'Europe/Berlin', now)).toBeNull();
    expect(parseWhen('13pm', 'Europe/Berlin', now)).toBeNull();
    expect(parseWhen('morgen', 'Europe/Berlin', now)).toBeNull();
    // round-3 F4/F8: German dot times, weekdays (2026-12-05 is a Saturday), "1h30"
    expect(at('20.30')).toBe('2026-12-05T19:30:00.000Z');
    expect(at('18.30 Uhr')).toBe('2026-12-05T17:30:00.000Z');
    expect(at('Freitag 18:00')).toBe('2026-12-11T17:00:00.000Z');
    expect(at('samstag 20:00')).toBe('2026-12-05T19:00:00.000Z');
    expect(at('samstag 9:00')).toBe('2026-12-12T08:00:00.000Z');
    expect(at('monday 9am')).toBe('2026-12-07T08:00:00.000Z');
    expect(parseDuration('1h30')).toBe(5_400_000);
    // round-3 F4/F8: German dot times, weekdays (2026-12-05 is a Saturday), "1h30"
    expect(at('20.30')).toBe('2026-12-05T19:30:00.000Z');
    expect(at('18.30 Uhr')).toBe('2026-12-05T17:30:00.000Z');
    expect(at('Freitag 18:00')).toBe('2026-12-11T17:00:00.000Z');
    expect(at('samstag 20:00')).toBe('2026-12-05T19:00:00.000Z');
    expect(at('samstag 9:00')).toBe('2026-12-12T08:00:00.000Z');
    expect(at('monday 9am')).toBe('2026-12-07T08:00:00.000Z');
    expect(parseDuration('1h30')).toBe(5_400_000);
  });

  it('formats', () => {
    expect(formatMs(5_400_000)).toBe('1h 30m');
    expect(formatMs(61_000)).toBe('1m 1s');
    expect(formatMs(0)).toBe('0s');
  });
});

describe('Timers', () => {
  const setup = (db = openDb(':memory:')) => {
    const fired: TimerRow[] = [];
    return { db, fired, timers: new Timers(db, (t) => void fired.push(t)) };
  };

  it('fires a due timer exactly once, even when ticked twice', async () => {
    const { timers, fired } = setup();
    timers.create('timer', 'u', 'g', 'c', 'Pizza', 2_000, 1_000);
    expect(await timers.tick(1_500)).toBe(0);
    expect(await timers.tick(2_000)).toBe(1);
    expect(await timers.tick(9_000)).toBe(0);
    expect(fired.map((t) => t.name)).toEqual(['Pizza']);
  });

  it('survives a restart: a new Timers on the same DB fires what is pending', async () => {
    const path = `/tmp/claude-1000/claudius-timers-${process.pid}.db`;
    const a = setup(openDb(path));
    a.timers.create('reminder', 'u', 'g', 'c', 'Müll raus', 5_000, 1_000);
    a.db.close();
    const b = setup(openDb(path));
    await b.timers.tick(6_000);
    expect(b.fired).toHaveLength(1);
    expect(b.fired[0]).toMatchObject({ kind: 'reminder', name: 'Müll raus', channel_id: 'c' });
    b.db.close();
  });

  it('cancel by name or id, only own timers', () => {
    const { timers } = setup();
    const t1 = timers.create('timer', 'u', 'g', 'c', 'Tee', 99_000, 1_000);
    timers.create('timer', 'other', 'g', 'c', 'Tee', 99_000, 1_000);
    expect(timers.cancel('u', 'tee')).toBe(1);
    expect(timers.cancel('u', String(t1.id))).toBe(0);
    expect(timers.list('other')).toHaveLength(1);
  });

  it('rejects past or absurd times and caps pending timers', () => {
    const { timers } = setup();
    expect(() => timers.create('timer', 'u', 'g', 'c', 'x', 500, 1_000)).toThrow();
    expect(() => timers.create('timer', 'u', 'g', 'c', 'x', 1_000 + 400 * 86400_000, 1_000)).toThrow();
    for (let n = 0; n < 25; n++) timers.create('timer', 'u', 'g', 'c', `t${n}`, 99_000, 1_000);
    expect(() => timers.create('timer', 'u', 'g', 'c', 'x', 99_000, 1_000)).toThrow(/too many/);
  });

  it('accepts up to exactly 366 days ahead at a real clock, and no further', () => {
    const { timers } = setup();
    const now = Date.UTC(2026, 11, 5);
    const max = 366 * 24 * 3600 * 1000;
    expect(timers.create('reminder', 'u', 'g', 'c', 'in a day', now + 86400_000, now).state).toBe('pending');
    expect(timers.create('reminder', 'u', 'g', 'c', 'edge', now + max, now).fires_at).toBe(now + max);
    expect(() => timers.create('reminder', 'u', 'g', 'c', 'too far', now + max + 1, now)).toThrow(/range/);
    expect(timers.get(1)!.kind).toBe('reminder');
  });

  it('F7: a failed notification is retried a minute later, not lost', async () => {
    const db = openDb(':memory:');
    let fail = true;
    const got: string[] = [];
    const timers = new Timers(db, (t) => {
      if (fail) throw new Error('discord down');
      got.push(t.name);
    });
    timers.create('reminder', 'u', 'g', 'c', 'Müll', 2_000, 1_000);
    await timers.tick(2_000);
    expect(got).toEqual([]);
    fail = false;
    await timers.tick(30_000);
    expect(got).toEqual([]);
    await timers.tick(62_000);
    expect(got).toEqual(['Müll']);
    await timers.tick(200_000);
    expect(got).toEqual(['Müll']);
  });

  it('stopwatch start / status / stop', () => {
    const { timers } = setup();
    expect(timers.stopwatchStart('u', 'g', 'c', 1_000)).toBe('started');
    expect(timers.stopwatchStart('u', 'g', 'c', 2_000)).toBe('running');
    expect(timers.stopwatchStop('u', 61_000)).toBe(60_000);
    expect(timers.stopwatchStop('u', 70_000)).toBeNull();
  });

  it('a stopwatch never fires as a timer', async () => {
    const { timers, fired } = setup();
    timers.stopwatchStart('u', 'g', 'c', 1_000);
    await timers.tick(10 ** 13);
    expect(fired).toHaveLength(0);
  });
});
