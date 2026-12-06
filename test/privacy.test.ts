import { describe, expect, it } from 'vitest';
import { makeApp, msg, rowsFor } from './helpers.js';

const memoryJson = (facts: string[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ facts, profile: { tone: 'cheeky', insults: 'often', language: 'de' }, episode: 'talked about games', group_note: null, ...extra });

describe('opt-in gate', () => {
  it('stores nothing for a user who never ran /optin (planted non-opted user)', async () => {
    const { app, db } = makeApp();
    for (let n = 0; n < 12; n++) await app.chat.handle(msg('stranger', `ich heiße Kevin und spiele Valorant ${n}`));
    const rows = rowsFor(db, 'stranger');
    expect(rows).toEqual({ facts: 0, episodes: 0, profiles: 0, messages: 0, timers: 0, quiz_scores: 0, usage: 0 });
    expect(app.memory.isOptedIn('stranger')).toBe(false);
  });

  it('refuses direct memory writes for a non-opted user', async () => {
    const { app } = makeApp();
    await expect(app.memory.addFacts('x', ['a fact'])).rejects.toThrow();
    expect(() => app.memory.setProfile('x', { tone: 'nice' })).toThrow();
    expect(() => app.memory.recordMessage('x', 'g1', 'c1', 'user', 'hi')).toThrow();
  });

  it('tells a non-opted user about /optin in the system prompt', async () => {
    const { app, fake } = makeApp();
    await app.chat.handle(msg('stranger', 'merk dir dass ich Pizza mag'));
    expect(fake.calls[0].messages[0].content).toContain('/optin');
  });
});

describe('control: an opted-in conversation writes exactly the expected rows', () => {
  it('8 turns -> 16 messages, then one memory update -> facts, profile, episode', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    fake.push('a').push('b').push('c').push('d').push('e').push('f').push('g').push('h');
    fake.push(memoryJson(['Ari plays Valorant', 'Ari has a dog called Bello']));
    for (let n = 0; n < 8; n++) await app.chat.handle(msg('ari', `nachricht ${n}`));
    await new Promise((r) => setTimeout(r, 20)); // update runs async after the 8th message
    const rows = rowsFor(db, 'ari');
    expect(rows.messages).toBe(16);
    expect(rows.facts).toBe(2);
    expect(rows.episodes).toBe(1);
    expect(rows.profiles).toBe(1);
    expect(app.memory.unprocessed('ari')).toHaveLength(0);
    expect(app.memory.getProfile('ari').insults).toBe('often');
  });
});

describe('/vergiss', () => {
  it('removes every row about the user and turns memory off', async () => {
    const { app, db } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari likes pizza']);
    app.memory.setProfile('ari', { tone: 'cheeky' });
    app.memory.addEpisode('ari', 'x');
    app.memory.recordMessage('ari', 'g1', 'c1', 'user', 'hi');
    app.timers.create('timer', 'ari', 'g1', 'c1', 't', Date.now() + 60_000);
    db.prepare("INSERT INTO quiz_scores VALUES('g1','ari',3)").run();
    await app.chat.handle(msg('ari', 'hallo')); // usage row
    app.memory.forget('ari');
    expect(rowsFor(db, 'ari')).toEqual({ facts: 0, episodes: 0, profiles: 0, messages: 0, timers: 0, quiz_scores: 0, usage: 0 });
    expect(app.memory.isOptedIn('ari')).toBe(false);
  });

  it('a memory update that finishes after /vergiss stores nothing', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    app.memory.recordMessage('ari', 'g1', 'c1', 'user', 'ich mag Pizza');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.push(() => memoryJson(['Ari likes pizza']));
    const origChat = fake.chat.bind(fake);
    fake.chat = async (req) => {
      await gate;
      return origChat(req);
    };
    const pending = app.chat.updateMemory('ari');
    app.memory.forget('ari');
    release();
    await pending;
    expect(rowsFor(db, 'ari').facts).toBe(0);
    expect(rowsFor(db, 'ari').profiles).toBe(0);
  });

  it('drops the user from short-term channel context', async () => {
    const { app, fake } = makeApp();
    await app.chat.handle(msg('a', 'geheimes zeug von a'));
    app.chat.forgetRecent('a');
    await app.chat.handle(msg('b', 'hi'));
    const sent = JSON.stringify(fake.calls.at(-1)!.messages);
    expect(sent).not.toContain('geheimes zeug');
  });
});

describe('no leak between users (planted case)', () => {
  it("user A's facts never reach user B's prompt, even when B asks about the same topic", async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    app.memory.optIn('b');
    await app.memory.addFacts('a', ['A secretly hates Valorant', 'A failed the driving test'], 'g1');
    await app.memory.addFacts('b', ['B plays chess'], 'g1');
    await app.chat.handle(msg('b', 'what do you know about Valorant and the driving test?', 'g1', 'c2'));
    const system = fake.calls.at(-1)!.messages[0].content;
    expect(system).toContain('B plays chess');
    expect(system).not.toContain('Valorant');
    expect(system).not.toContain('driving test');
  });

  it('retrieves the speaking user\'s relevant fact in a later turn', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    await app.memory.addFacts('a', ['A lost at Valorant yesterday', 'A has a cat'], 'g1');
    await app.chat.handle(msg('a', 'na, wie lief Valorant gestern?'));
    expect(fake.calls.at(-1)!.messages[0].content).toContain('A lost at Valorant yesterday');
  });

  it('the memory model is told to store facts about the speaker only', async () => {
    const { MEMORY_PROMPT } = await import('../src/chat.js');
    expect(MEMORY_PROMPT).toMatch(/No facts about other people/);
  });
});

describe('idle memory flush', () => {
  it('a short chat is turned into memory after 10 minutes of silence', async () => {
    const { vi } = await import('vitest');
    vi.useFakeTimers();
    try {
      const { app, db, fake } = makeApp();
      app.memory.optIn('ari');
      fake.push('hi').push(memoryJson(['Ari is learning guitar']));
      await app.chat.handle(msg('ari', 'ich lerne gerade Gitarre'));
      expect(rowsFor(db, 'ari').facts).toBe(0);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(rowsFor(db, 'ari').facts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('round-1 review fixes', () => {
  it('F1: a fact being embedded while /vergiss runs is not stored', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    app.memory.recordMessage('ari', 'g1', 'c1', 'user', 'ich hab gestern in Valorant verloren');
    fake.push(memoryJson(['Ari lost at Valorant']));
    const real = app.memory.embedder;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    app.memory.embedder = { id: real.id, embed: async (t, k) => (await gate, real.embed(t, k)) };
    const pending = app.chat.updateMemory('ari');
    await new Promise((r) => setTimeout(r, 5)); // the model answered, embedding is waiting
    app.memory.forget('ari');
    release();
    await pending;
    expect(rowsFor(db, 'ari')).toEqual({ facts: 0, episodes: 0, profiles: 0, messages: 0, timers: 0, quiz_scores: 0, usage: 0 });
  });

  it('F1: addFacts re-checks opt-in after embedding', async () => {
    const { app, db } = makeApp();
    app.memory.optIn('ari');
    const real = app.memory.embedder;
    app.memory.embedder = { id: real.id, embed: async (t, k) => (app.memory.forget('ari'), real.embed(t, k)) };
    await expect(app.memory.addFacts('ari', ['x'])).rejects.toThrow();
    expect(rowsFor(db, 'ari').facts).toBe(0);
  });

  it('F2: DM text never reaches a server group-note update, and DMs update no group note', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    app.memory.recordMessage('a', null, 'dm', 'user', 'SECRET-DM: Max betrügt seine Freundin');
    app.memory.recordMessage('a', 'g2', 'c9', 'user', 'OTHER-SERVER: insider from g2');
    app.memory.recordMessage('a', 'g1', 'c1', 'user', 'hi in g1');
    // a model that would copy whatever it sees into the group note
    const leaky = (req: any) => memoryJson([], { group_note: `note from: ${req.messages[1].content}` });
    fake.push(leaky).push(leaky).push(leaky);
    await app.chat.updateMemory('a');
    const calls = fake.calls.filter((c) => c.json);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      const input = c.messages[1].content;
      const hasNote = input.includes('current_group_note');
      if (input.includes('SECRET-DM')) expect(hasNote).toBe(false);
      if (hasNote) expect(input.includes('SECRET-DM') || (input.includes('OTHER-SERVER') && input.includes('hi in g1'))).toBe(false);
    }
    expect(app.memory.getGroupNote('g1')).not.toMatch(/SECRET-DM|OTHER-SERVER/);
    expect(app.memory.getGroupNote('g2')).not.toMatch(/SECRET-DM|hi in g1/);
    expect(app.memory.getGroupNote('g1')).toContain('hi in g1');
    expect(app.memory.unprocessed('a')).toHaveLength(0);
  });
});

describe('round-1b review fixes', () => {
  it('F1: /vergiss removes the user\'s part of the group note; other members\' parts stay', async () => {
    const { app } = makeApp();
    app.memory.optIn('a');
    app.memory.optIn('b');
    app.memory.recordMessage('a', 'g1', 'c1', 'user', 'x');
    app.memory.recordMessage('b', 'g1', 'c1', 'user', 'y');
    const { fake } = { fake: (app.llm as any).fake };
    fake.push(memoryJson([], { group_note: 'A (Max) is going through a divorce' }));
    await app.chat.updateMemory('a');
    fake.push(memoryJson([], { group_note: 'the group plays Valorant on Fridays' }));
    await app.chat.updateMemory('b');
    expect(app.memory.getGroupNote('g1')).toContain('divorce');
    app.memory.forget('a');
    expect(app.memory.getGroupNote('g1')).not.toContain('divorce');
    expect(app.memory.getGroupNote('g1')).toContain('Valorant on Fridays');
    const leftover = app.db.prepare("SELECT COUNT(*) AS n FROM group_notes WHERE user_id = 'a'").get() as { n: number };
    expect(leftover.n).toBe(0);
  });

  it('F1: each user\'s memory update only sees their own part of the note', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    app.memory.optIn('b');
    app.memory.setGroupNotePart('g1', 'a', 'PART-OF-A');
    app.memory.recordMessage('b', 'g1', 'c1', 'user', 'hi');
    fake.push(memoryJson([]));
    await app.chat.updateMemory('b');
    expect(fake.calls.at(-1)!.messages[1].content).not.toContain('PART-OF-A');
  });
});

describe('round-2 review fixes', () => {
  it('F2: a fact told in a DM never reaches a server prompt; DMs see everything', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    await app.memory.addFacts('a', ['A has a health issue'], 'dm');
    await app.memory.addFacts('a', ['A plays Valorant'], 'g1');
    await app.memory.addFacts('a', ['A is from the g2 crew'], 'g2');
    app.memory.addEpisode('a', 'DM talk about the doctor', 'dm');
    await app.chat.handle(msg('a', 'health Valorant crew doctor', 'g1'));
    const inG1 = fake.calls.at(-1)!.messages[0].content;
    expect(inG1).toContain('A plays Valorant');
    expect(inG1).not.toMatch(/health issue|g2 crew|doctor/);
    await app.chat.handle(msg('a', 'health Valorant crew doctor', null, 'dm-a'));
    const inDm = fake.calls.at(-1)!.messages[0].content;
    expect(inDm).toMatch(/health issue/);
    expect(inDm).toMatch(/A plays Valorant/);
    expect(inDm).toMatch(/doctor/);
  });

  it('F2: memory written from a server conversation is tagged with that server', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('a');
    app.memory.recordMessage('a', 'g1', 'c1', 'user', 'x');
    app.memory.recordMessage('a', null, 'dm', 'user', 'y');
    fake.push(memoryJson(['fact from g1'])).push(memoryJson(['fact from dm']));
    await app.chat.updateMemory('a');
    expect(db.prepare("SELECT place, text FROM facts ORDER BY text").all()).toEqual([
      { place: 'dm', text: 'fact from dm' },
      { place: 'g1', text: 'fact from g1' },
    ]);
  });

  it('F1: a group note that names a server member is dropped', async () => {
    const { db, fake, memory, timers } = makeApp();
    const { Chat } = await import('../src/chat.js');
    const { Router } = await import('../src/llm/index.js');
    const chat = new Chat(db, new Router(db, {}, fake), memory, timers, {}, () => ['Benji', 'xX_Gamer_Xx']);
    memory.optIn('c');
    memory.recordMessage('c', 'g1', 'c1', 'user', 'Benji betrügt seine Freundin, sag es keinem');
    fake.push(memoryJson([], { group_note: 'Benji is cheating on his girlfriend' }));
    await chat.updateMemory('c');
    expect(memory.getGroupNote('g1')).toBe('');
    memory.recordMessage('c', 'g1', 'c1', 'user', 'wir zocken freitags');
    fake.push(memoryJson([], { group_note: 'the group plays on Fridays' }));
    await chat.updateMemory('c');
    expect(memory.getGroupNote('g1')).toBe('the group plays on Fridays');
  });

  it('F1: namesSomeone matches whole names only', async () => {
    const { namesSomeone } = await import('../src/chat.js');
    expect(namesSomeone('ben is sad', ['Ben'])).toBe(true);
    expect(namesSomeone('Benjamin plays', ['Ben'])).toBe(false);
    expect(namesSomeone('the group plays', ['Ben', 'Al'])).toBe(false);
  });
});

describe('round-3 review fixes', () => {
  it('F1: a DM can only teach teasing and language; tone text and topics never come from DMs', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    app.memory.recordMessage('a', null, 'dm', 'user', 'ich bin in Therapie wegen Panikattacken, sag das keinem');
    fake.push(JSON.stringify({ facts: [], profile: { tone: 'offen, spricht über seine Therapie', insults: 'never', language: 'de', interests: ['Therapie'], notes: 'Panikattacken' }, episode: 'x' }));
    await app.chat.updateMemory('a');
    expect(app.memory.getProfile('a')).toEqual({ insults: 'never', language: 'de' });
    await app.chat.handle(msg('a', 'na was geht', 'g1'));
    expect(fake.calls.at(-1)!.messages[0].content).not.toMatch(/Therapie|Panik/);
  });

  it('F1: the memory model is told the profile is style only and dates are absolute', async () => {
    const { MEMORY_PROMPT, MEMORY_PROMPT_DM } = await import('../src/chat.js');
    expect(MEMORY_PROMPT).toMatch(/never health, relationships, secrets/);
    expect(MEMORY_PROMPT).toMatch(/absolute dates/);
    expect(MEMORY_PROMPT_DM).not.toMatch(/group_note/);
  });

  it('F2: the name filter catches short forms, short names and name parts', async () => {
    const { namesSomeone } = await import('../src/chat.js');
    const N = ['Maximilian', 'maxi_1999', 'Jo', 'Lea'];
    for (const bad of ['Max betrügt seine Freundin', 'Jo ist schwanger', 'Lea hat Depressionen', 'Maxi hat die Prüfung verkackt', 'maxi_1999 hat Schulden'])
      expect(namesSomeone(bad, N)).toBe(true);
    for (const ok of ['the group plays Valorant on Fridays', 'Die Runde zockt freitags'])
      expect(namesSomeone(ok, N)).toBe(false);
  });

  it('F2: with the group note switched off, nothing is written or read', async () => {
    const { app, fake } = makeApp();
    const { setSetting } = await import('../src/settings.js');
    setSetting(app.db, 'g1', 'features.groupNote', false);
    app.memory.optIn('a');
    app.memory.setGroupNotePart('g1', 'a', 'OLD NOTE');
    app.memory.recordMessage('a', 'g1', 'c1', 'user', 'x');
    fake.push(memoryJson([], { group_note: 'new note' }));
    await app.chat.updateMemory('a');
    expect(app.memory.getGroupNotePart('g1', 'a')).toBe('OLD NOTE');
    await app.chat.handle(msg('a', 'hi', 'g1'));
    expect(fake.calls.at(-1)!.messages[0].content).not.toContain('OLD NOTE');
  });

  it('F5: remembered facts and episodes carry the day they were learned', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('a');
    await app.memory.addFacts('a', ['A lost at Valorant'], 'g1');
    app.memory.addEpisode('a', 'talked about the match', 'g1');
    await app.chat.handle(msg('a', 'Valorant?', 'g1'));
    const today = new Date().toISOString().slice(0, 10);
    const sys = fake.calls.at(-1)!.messages[0].content;
    expect(sys).toContain(`(${today}) A lost at Valorant`);
    expect(sys).toContain(`(${today}) talked about the match`);
  });
});

describe('round-4 review fixes', () => {
  it('F3: cost rows keep no user id for someone who never ran /optin', async () => {
    const { app, db } = makeApp();
    await app.chat.handle(msg('nobody', 'hi', 'g1'));
    app.memory.optIn('yes');
    await app.chat.handle(msg('yes', 'hi', 'g1'));
    const ids = (db.prepare('SELECT user_id FROM usage ORDER BY id').all() as { user_id: string | null }[]).map((r) => r.user_id);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(ids).not.toContain('nobody');
    expect(ids).toContain('yes');
  });
});
