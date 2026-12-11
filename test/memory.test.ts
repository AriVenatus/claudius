import { describe, expect, it } from 'vitest';
import { FACT_SPREAD, MEMORY_PROMPT, parseMemoryJson } from '../src/chat.js';
import { makeApp, msg } from './helpers.js';

const facts = (db: any, user: string) => (db.prepare('SELECT id, place, text FROM facts WHERE user_id = ? ORDER BY id').all(user) as { id: number; place: string; text: string }[]);

/** Runs one memory update for `user` in g1 with the scripted model answer; returns the request the model saw. */
async function update(app: any, fake: any, user: string, answer: object) {
  let seen: any;
  fake.push((req: any) => ((seen = JSON.parse(String(req.messages[1].content))), JSON.stringify(answer)));
  app.memory.recordMessage(user, 'g1', 'c1', 'user', 'ich spiel jetzt kein Valorant mehr, nur noch Rocket League');
  await app.chat.updateMemory(user);
  return seen;
}

describe('memory updates see, correct and remove known facts', () => {
  it('the model sees the known facts of this place with ids, and can correct and remove them', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari spielt Valorant', 'Ari hat einen Hund namens Bello'], 'g1');
    await app.memory.addFacts('ari', ['Ari ist in Lisa verliebt'], 'dm'); // a DM secret
    const [valo, dog] = facts(db, 'ari');
    const seen = await update(app, fake, 'ari', { facts: ['Ari spielt Rocket League'], update: [{ id: dog.id, text: 'Ari hat einen Hund namens Bello, einen Labrador' }], remove: [valo.id] });
    expect(seen.known_facts).toEqual([{ id: valo.id, text: 'Ari spielt Valorant' }, { id: dog.id, text: 'Ari hat einen Hund namens Bello' }]);
    expect(JSON.stringify(seen)).not.toMatch(/Lisa/); // DM facts never reach a server update
    expect(facts(db, 'ari').map((f) => f.text)).toEqual(['Ari hat einen Hund namens Bello, einen Labrador', 'Ari ist in Lisa verliebt', 'Ari spielt Rocket League']);
  });

  it('ids the model was not shown are ignored: no other user, no other place', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    app.memory.optIn('ben');
    await app.memory.addFacts('ben', ['Ben spielt Schach'], 'g1');
    await app.memory.addFacts('ari', ['Ari mag Pizza'], 'dm');
    const [benFact] = facts(db, 'ben');
    const [ariDm] = facts(db, 'ari');
    await update(app, fake, 'ari', { facts: [], update: [{ id: benFact.id, text: 'gehackt' }], remove: [benFact.id, ariDm.id] });
    expect(facts(db, 'ben').map((f) => f.text)).toEqual(['Ben spielt Schach']);
    expect(facts(db, 'ari').map((f) => f.text)).toEqual(['Ari mag Pizza']);
  });

  it('a new fact that repeats a stored one is not stored twice', async () => {
    const { app, db, fake } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari spielt Valorant'], 'g1');
    await update(app, fake, 'ari', { facts: ['Ari spielt Valorant', 'Ari spielt Valorant', 'Ari wohnt in Köln'] });
    expect(facts(db, 'ari').map((f) => f.text)).toEqual(['Ari spielt Valorant', 'Ari wohnt in Köln']);
  });

  it('the parser keeps update and remove sane', () => {
    const out = parseMemoryJson('{"facts":[],"update":[{"id":3,"text":"neu"},{"id":"x","text":"y"},{"id":4}],"remove":[5,"6",7.5]}');
    expect(out.update).toEqual([{ id: 3, text: 'neu' }]);
    expect(out.remove).toEqual([5]);
    expect(parseMemoryJson('kaputt')).toEqual({ facts: [], update: [], remove: [] });
  });

  it('the prompt keeps jokes, sarcasm and misheard lines out', () => {
    expect(MEMORY_PROMPT).toMatch(/Never store jokes, sarcasm, banter, boasting, exaggerations/);
    expect(MEMORY_PROMPT).toMatch(/misheard/);
    expect(MEMORY_PROMPT).toMatch(/Skip anything already in known_facts/);
  });
});

describe('fact search', () => {
  it('a short line is searched together with the lines before it', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari hat einen Hund namens Bello', 'Ari spielt Valorant'], 'g1');
    fake.push('ok');
    await app.chat.handle(msg('ari', 'mein Hund Bello hat heute gebellt'));
    fake.push('ok');
    await app.chat.handle(msg('ari', 'und du?'));
    const system = String(fake.calls.at(-1)!.messages[0].content);
    expect(system).toMatch(/Hund namens Bello/);
    expect(system).toMatch(/What you remember about name-ari \(only about name-ari, nobody else in the chat\)/);
  });

  it('the search uses only the speaker\'s own lines, never another person\'s', async () => {
    const { app, fake } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari trinkt gern Kaffee'], 'g1');
    const queries: string[] = [];
    const embed = app.memory.embedder.embed.bind(app.memory.embedder);
    app.memory.embedder.embed = async (texts: string[], kind: 'query' | 'passage') => (kind === 'query' && queries.push(...texts), embed(texts, kind));
    fake.push('ok');
    await app.chat.handle(msg('ari', 'ich trink grad Kaffee'));
    fake.push('ok');
    await app.chat.handle(msg('ben', 'ich war letztes Jahr in Paris'));
    fake.push('ok');
    await app.chat.handle(msg('ari', 'und du?'));
    expect(queries.at(-1)).toBe('ich trink grad Kaffee\nund du?');
    expect(queries.at(-1)).not.toMatch(/Paris/);
  });

  it('memory never learns facts from Claudius\' lines, and the prompt says whose facts these are', () => {
    expect(MEMORY_PROMPT).toMatch(/Take facts only from the user's own lines/);
    expect(MEMORY_PROMPT).toMatch(/never turn anything from a Claudius line into a fact about this user/);
  });

  it('facts far below the best match are left out; without a spread everything up to k stays', async () => {
    const { app } = makeApp();
    app.memory.optIn('ari');
    await app.memory.addFacts('ari', ['Ari hat einen Hund namens Bello', 'Ari trinkt gern Kaffee'], 'g1');
    const close = await app.memory.searchFacts('ari', 'Hund Bello', 8, 'g1', FACT_SPREAD);
    expect(close.map((f) => f.replace(/^\(\S+\) /, ''))).toEqual(['Ari hat einen Hund namens Bello']);
    expect(await app.memory.searchFacts('ari', 'Hund Bello', 8, 'g1')).toHaveLength(2);
  });
});
