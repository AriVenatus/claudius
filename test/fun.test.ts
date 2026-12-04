import { describe, expect, it } from 'vitest';
import { dueDailyQuestions, localClock, makeQuiz, parsePoll, parseQuiz, pollFromSentence, splitOptions } from '../src/fun.js';
import { setSetting } from '../src/settings.js';
import { randomTool } from '../src/tools/index.js';
import { makeApp } from './helpers.js';

describe('quiz', () => {
  it('parses a valid question and rejects broken ones', () => {
    expect(parseQuiz('```json\n{"question":"2+2?","options":["3","4","5","6"],"answer":1}\n```')).toEqual({ question: '2+2?', options: ['3', '4', '5', '6'], answer: 1 });
    expect(parseQuiz('{"question":"x","options":["a","b"],"answer":2}')).toBeNull();
    expect(parseQuiz('{"question":"x","options":["a"],"answer":0}')).toBeNull();
    expect(parseQuiz('kein json')).toBeNull();
  });

  it('makeQuiz goes through the LLM in the guild language', async () => {
    const { app, fake } = makeApp();
    fake.push('{"question":"Hauptstadt von Frankreich?","options":["Paris","Rom","Bern","Wien"],"answer":0}');
    expect((await makeQuiz(app, 'g1', 'u', 'Geografie'))?.answer).toBe(0);
    expect(fake.calls[0].messages[0].content).toMatch(/German.*Geografie/);
  });
});

describe('polls', () => {
  it('splits options', () => {
    expect(splitOptions('Pizza; Döner;  ; Sushi; Pizza')).toEqual(['Pizza', 'Döner', 'Sushi']);
    expect(splitOptions('a, b')).toEqual(['a', 'b']);
    expect(splitOptions(Array.from({ length: 15 }, (_, i) => `o${i}`).join(';'))).toHaveLength(10);
  });

  it('builds a poll from a sentence', async () => {
    const { app, fake } = makeApp();
    fake.push('{"question":"Wo essen wir?","options":["Pizza","Döner"]}');
    expect(await pollFromSentence(app, 'g1', 'u', 'mach ne umfrage wo wir essen')).toEqual({ question: 'Wo essen wir?', options: ['Pizza', 'Döner'] });
    expect(parsePoll('{"question":"x","options":["only"]}')).toBeNull();
  });
});

describe('random', () => {
  it('dice, coin, pick are bounded', () => {
    let n = 0;
    const seq = () => [0, 0.999, 0.5][n++ % 3];
    expect(randomTool({ kind: 'dice', sides: 6, count: 3 }, seq)).toBe('1, 6, 4 (sum 11)');
    expect(randomTool({ kind: 'dice', sides: 1, count: 99 }, () => 0.99).split(',').length).toBe(20);
    expect(randomTool({ kind: 'coin' }, () => 0.1)).toMatch(/Kopf/);
    expect(randomTool({ kind: 'pick', options: ['a', 'b'] }, () => 0.7)).toBe('b');
    expect(randomTool({ kind: 'pick', options: [] })).toMatch(/No options/);
  });
});

describe('daily question', () => {
  it('is due once per local day, only after the set time and only when enabled', () => {
    const { app, db } = makeApp();
    setSetting(db, 'g1', 'dailyQuestion.channelId', 'chan');
    setSetting(db, 'g1', 'dailyQuestion.time', '18:00');
    const at = (h: number, d = 5) => new Date(Date.UTC(2026, 11, d, h - 1, 0)); // Berlin = UTC+1
    expect(dueDailyQuestions(app, at(18))).toEqual([]); // feature still off
    setSetting(db, 'g1', 'features.dailyQuestion', true);
    expect(dueDailyQuestions(app, at(17))).toEqual([]);
    expect(dueDailyQuestions(app, at(18))).toEqual([{ guildId: 'g1', channelId: 'chan' }]);
    expect(dueDailyQuestions(app, at(20))).toEqual([]);
    expect(dueDailyQuestions(app, at(18, 6))).toHaveLength(1);
  });

  it('local clock', () => {
    expect(localClock(new Date(Date.UTC(2026, 11, 5, 23, 30)), 'Europe/Berlin')).toEqual({ hm: '00:30', day: '2026-12-06' });
  });
});
