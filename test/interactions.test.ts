import { describe, expect, it } from 'vitest';
import { handleInteraction } from '../src/commands/handlers.js';
import { getSettings, setSetting } from '../src/settings.js';
import { fakeInteraction } from './discord-fake.js';
import { makeApp, rowsFor } from './helpers.js';

const text = (r: any) => (typeof r === 'string' ? r : r?.content ?? '');

describe('admin gate at the Discord layer', () => {
  it('a non-admin cannot open /settings, /stats or /admin', async () => {
    const { app } = makeApp();
    for (const commandName of ['settings', 'stats', 'admin']) {
      const { i, replies } = fakeInteraction({ kind: 'command', userId: 'pleb', commandName, sub: 'mute', options: { minutes: 5 } });
      await handleInteraction(i, app);
      expect(text(replies[0])).toMatch(/Nur|Admins/);
    }
    expect(getSettings(app.db, 'g1').mutedUntil).toBe(0);
  });

  it('a non-admin cannot change a setting through a forged component interaction', async () => {
    const { app } = makeApp();
    const { i, replies } = fakeInteraction({ kind: 'select', userId: 'pleb', customId: 'set:features', values: [] });
    await handleInteraction(i, app);
    expect(text(replies[0])).toMatch(/Admins/);
    expect(getSettings(app.db, 'g1').features.quiz).toBe(true);
  });

  it('an admin (Manage Server) can toggle features via the select menu', async () => {
    const { app } = makeApp();
    const { i } = fakeInteraction({ kind: 'select', userId: 'mod', manageGuild: true, customId: 'set:features', values: ['poll', 'dice'] });
    await handleInteraction(i, app);
    const f = getSettings(app.db, 'g1').features;
    expect(f.poll && f.dice).toBe(true);
    expect(f.quiz || f.search || f.timers).toBe(false);
  });

  it('the configured admin role is an admin; the owner can mute', async () => {
    const { app } = makeApp({ ownerId: 'boss' });
    setSetting(app.db, 'g1', 'permissions.adminRoleId', 'mods');
    const a = fakeInteraction({ kind: 'select', userId: 'r', roles: ['mods'], customId: 'set:language', values: ['en'] });
    await handleInteraction(a.i, app);
    expect(getSettings(app.db, 'g1').language).toBe('en');
    const b = fakeInteraction({ kind: 'command', userId: 'boss', commandName: 'admin', sub: 'mute', options: { minutes: 10 } });
    await handleInteraction(b.i, app);
    expect(getSettings(app.db, 'g1').mutedUntil).toBeGreaterThan(Date.now());
  });

  it('/vergiss for another user: denied for a non-admin, allowed for an admin', async () => {
    const { app, db } = makeApp();
    app.memory.optIn('victim');
    await app.memory.addFacts('victim', ['victim likes tea']);
    const other = { id: 'victim', username: 'victim' };
    const no = fakeInteraction({ kind: 'command', userId: 'pleb', commandName: 'forget', options: { user: other } });
    await handleInteraction(no.i, app);
    expect(rowsFor(db, 'victim').facts).toBe(1);
    const yes = fakeInteraction({ kind: 'command', userId: 'mod', manageGuild: true, commandName: 'forget', options: { user: other } });
    await handleInteraction(yes.i, app);
    expect(rowsFor(db, 'victim').facts).toBe(0);
  });

  it('/profil of another user is admin-only', async () => {
    const { app } = makeApp();
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'pleb', commandName: 'profile', options: { user: { id: 'x', username: 'x' } } });
    await handleInteraction(i, app);
    expect(text(replies[0])).toMatch(/Admins/);
    expect(replies[0].embeds).toBeUndefined();
  });

  it('a disabled feature command is refused', async () => {
    const { app } = makeApp();
    setSetting(app.db, 'g1', 'features.dice', false);
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'dice' });
    await handleInteraction(i, app);
    expect(text(replies[0])).toMatch(/ausgeschaltet/);
  });

  it('a banned user is refused', async () => {
    const { app } = makeApp();
    app.memory.setBanned('bad', 'g1', true);
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'bad', commandName: 'coin' });
    await handleInteraction(i, app);
    expect(text(replies[0])).toMatch(/gesperrt/);
  });
});

describe('mute and channel allowlist on commands', () => {
  it('feature commands are refused when muted or outside the allowed channels; /vergiss still works', async () => {
    const { app } = makeApp();
    setSetting(app.db, 'g1', 'mutedUntil', Date.now() + 60_000);
    const a = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'coin' });
    await handleInteraction(a.i, app);
    expect(text(a.replies[0])).toMatch(/stummgeschaltet/);
    setSetting(app.db, 'g1', 'mutedUntil', 0);
    setSetting(app.db, 'g1', 'permissions.allowedChannels', ['other']);
    const b = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'coin' });
    await handleInteraction(b.i, app);
    expect(text(b.replies[0])).toMatch(/Channel/);
    const c = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'forget' });
    await handleInteraction(c.i, app);
    expect(text(c.replies[0])).toMatch(/vergessen/);
  });
});

describe('mention detection', () => {
  it('strips user and managed-role mentions', async () => {
    const { stripMention } = await import('../src/bot.js');
    expect(stripMention('<@123> na du <@!123>', '123')).toBe('na du');
    expect(stripMention('<@&999> timer 5m', '123', '999')).toBe('timer 5m');
  });
});

describe('/vergiss fakt', () => {
  it('deletes one own fact, never someone else\'s', async () => {
    const { app, db } = makeApp();
    app.memory.optIn('a');
    app.memory.optIn('b');
    await app.memory.addFacts('a', ['a1', 'a2']);
    await app.memory.addFacts('b', ['b1']);
    const bFact = (db.prepare("SELECT id FROM facts WHERE user_id = 'b'").get() as { id: number }).id;
    const aFact = (db.prepare("SELECT id FROM facts WHERE user_id = 'a' ORDER BY id").get() as { id: number }).id;
    const steal = fakeInteraction({ kind: 'command', userId: 'a', commandName: 'forget', options: { fact: bFact } });
    await handleInteraction(steal.i, app);
    expect(text(steal.replies[0])).toMatch(/Kein Fakt/);
    expect(rowsFor(db, 'b').facts).toBe(1);
    const own = fakeInteraction({ kind: 'command', userId: 'a', commandName: 'forget', options: { fact: aFact } });
    await handleInteraction(own.i, app);
    expect(rowsFor(db, 'a').facts).toBe(1);
    expect(app.memory.isOptedIn('a')).toBe(true);
  });
});

describe('first-run and error copy', () => {
  it('/hilfe answers privately with the command overview', async () => {
    const { app } = makeApp();
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'help' });
    await handleInteraction(i, app);
    const e = replies[0].embeds[0].data;
    expect(replies[0].flags).toBeDefined();
    expect(e.title).toBe('Was Claudius kann');
    expect(e.fields.map((f: any) => f.name)).toHaveLength(6);
  });

  it('the welcome is short and points to /hilfe instead of repeating it', async () => {
    const { welcomeEmbed } = await import('../src/commands/handlers.js');
    const d = welcomeEmbed('de').data;
    expect(d.fields ?? []).toHaveLength(0);
    expect(d.description).toMatch(/\/hilfe/);
    expect(d.description!.split('\n').length).toBeLessThanOrEqual(3);
  });

  it('a missing AI key: non-admins get a short German hint, admins get the fix', async () => {
    const { app } = makeApp();
    setSetting(app.db, 'g1', 'ai.chatModel', 'gpt-x');
    const user = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'roastme' });
    await handleInteraction(user.i, app);
    const userText = text(user.replies[0]);
    expect(userText).toMatch(/nicht fertig eingerichtet/);
    expect(userText).not.toMatch(/LLM_API_KEY|provider/);
    const mod = fakeInteraction({ kind: 'command', userId: 'mod', manageGuild: true, commandName: 'roastme' });
    await handleInteraction(mod.i, app);
    expect(text(mod.replies[0])).toMatch(/LLM_API_KEY/);
  });

  it('/profil shows readable style lines with the language name', async () => {
    const { app } = makeApp();
    app.memory.optIn('u');
    app.memory.setProfile('u', { tone: 'frech', insults: 'often', language: 'de' });
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'profile' });
    await handleInteraction(i, app);
    const style = replies[0].embeds[0].data.fields[1].value;
    expect(style).toBe('Ton: frech\nFrotzelt: oft\nSprache: Deutsch');
  });
});

describe('round-1 review fixes: admin scope', () => {
  it('F3: an admin cannot view or wipe a user who is not a member of their server; the owner can', async () => {
    const { app, db } = makeApp({ ownerId: 'boss' });
    app.memory.optIn('v');
    await app.memory.addFacts('v', ['V told the bot something private']);
    const target = { id: 'v', username: 'v' };
    const view = fakeInteraction({ kind: 'command', userId: 'mod2', manageGuild: true, commandName: 'profile', options: { user: target }, guildMembers: ['mod2'] });
    await handleInteraction(view.i, app);
    expect(text(view.replies[0])).toMatch(/Admins/);
    const wipe = fakeInteraction({ kind: 'command', userId: 'mod2', manageGuild: true, commandName: 'forget', options: { user: target }, guildMembers: ['mod2'] });
    await handleInteraction(wipe.i, app);
    expect(rowsFor(db, 'v').facts).toBe(1);
    const owner = fakeInteraction({ kind: 'command', userId: 'boss', commandName: 'forget', options: { user: target }, guildMembers: ['boss'] });
    await handleInteraction(owner.i, app);
    expect(rowsFor(db, 'v').facts).toBe(0);
  });

  it('F3: a ban only applies to the server that set it', async () => {
    const { app } = makeApp();
    const ban = fakeInteraction({ kind: 'command', userId: 'mod', manageGuild: true, commandName: 'admin', sub: 'ban', options: { user: { id: 'x', username: 'x' } } });
    await handleInteraction(ban.i, app);
    expect(app.memory.isBanned('x', 'g1')).toBe(true);
    expect(app.memory.isBanned('x', 'g2')).toBe(false);
    expect(app.memory.isBanned('x', null)).toBe(false);
  });

  it('F5: impossible times and the timer cap get a clear private answer, not "try again"', async () => {
    const { app } = makeApp();
    const past = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'remind', options: { when: '2025-01-01 10:00', text: 'x' } });
    await handleInteraction(past.i, app);
    expect(text(past.replies[0])).toMatch(/Vergangenheit/);
    for (let n = 0; n < 25; n++) app.timers.create('timer', 'u', 'g1', 'c1', `t${n}`, Date.now() + 60_000);
    const cap = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'timer', sub: 'start', options: { duration: '5m' } });
    await handleInteraction(cap.i, app);
    expect(text(cap.replies[0])).toMatch(/25 laufende Timer/);
  });

  it('F8: /vergiss says how many timers it stopped', async () => {
    const { app } = makeApp();
    app.timers.create('reminder', 'u', 'g1', 'c1', 'x', Date.now() + 60_000);
    const f = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'forget' });
    await handleInteraction(f.i, app);
    expect(text(f.replies[0])).toMatch(/1 laufenden Timer/);
  });

  it('F14: the quiz answer is not in the button ids, and one correct click scores', async () => {
    const { app, fake, db } = makeApp();
    fake.push('{"question":"2+2?","options":["3","4","5","6"],"answer":1}');
    const q = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'quiz' });
    await handleInteraction(q.i, app);
    const ids: string[] = q.replies.at(-1).components[0].components.map((b: any) => b.data.custom_id);
    expect(new Set(ids.map((x) => x.split(':')[1])).size).toBe(1);
    expect(ids.every((x) => x.split(':').length === 3 && /^quiz:[a-z0-9]+:[0-3]$/.test(x))).toBe(true);
    const click = (user: string, id: string) => {
      const c = fakeInteraction({ kind: 'button', userId: user, customId: id });
      c.i.message = { content: 'q', components: [] };
      return c;
    };
    const wrong = click('a', ids[0]);
    await handleInteraction(wrong.i, app);
    expect(text(wrong.replies[0])).toMatch(/Nope/);
    const right = click('b', ids[1]);
    await handleInteraction(right.i, app);
    const late = click('c', ids[1]);
    await handleInteraction(late.i, app);
    expect(text(late.replies[0])).toMatch(/Zu spät/);
    expect(db.prepare("SELECT user_id, points FROM quiz_scores").all()).toEqual([{ user_id: 'b', points: 1 }]);
  });
});

describe('round-1b review fixes: bans and copy', () => {
  it('F6: a banned user can still see and delete their data', async () => {
    const { app } = makeApp();
    app.memory.setBanned('bad', 'g1', true);
    for (const commandName of ['profile', 'forget', 'optin']) {
      const x = fakeInteraction({ kind: 'command', userId: 'bad', commandName });
      await handleInteraction(x.i, app);
      expect(JSON.stringify(x.replies[0])).not.toMatch(/gesperrt/);
    }
  });

  it('F9: the owner\'s ban applies everywhere, DMs included', async () => {
    const { app } = makeApp({ ownerId: 'boss' });
    const ban = fakeInteraction({ kind: 'command', userId: 'boss', commandName: 'admin', sub: 'ban', options: { user: { id: 'x', username: 'x' } } });
    await handleInteraction(ban.i, app);
    expect([app.memory.isBanned('x', 'g1'), app.memory.isBanned('x', 'g2'), app.memory.isBanned('x', null)]).toEqual([true, true, true]);
  });

  it('F4: /optin tells the user that server admins can see their memory', async () => {
    const { app } = makeApp();
    const x = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'optin' });
    await handleInteraction(x.i, app);
    expect(text(x.replies[0])).toMatch(/Admins/);
  });
});

describe('round-1b review fixes: mentions', () => {
  it('F7/F8: the client parses no mentions by default', async () => {
    const { createClient } = await import('../src/bot.js');
    const c = createClient();
    expect(c.options.allowedMentions).toEqual({ parse: [] });
    await c.destroy();
  });
});

describe('round-2 review fixes: UI', () => {
  it('F1: admins can see and clear the group note in /settings', async () => {
    const { app } = makeApp();
    app.memory.optIn('a');
    app.memory.setGroupNotePart('g1', 'a', 'running joke about pineapple pizza');
    const view = fakeInteraction({ kind: 'select', userId: 'mod', manageGuild: true, customId: 'set:cat', values: ['persona'] });
    await handleInteraction(view.i, app);
    expect(JSON.stringify(view.replies[0])).toContain('pineapple');
    const clear = fakeInteraction({ kind: 'button', userId: 'mod', manageGuild: true, customId: 'set:groupnote:clear' });
    await handleInteraction(clear.i, app);
    expect(app.memory.getGroupNote('g1')).toBe('');
  });

  it('F4: /profil lists the place of each fact and the user\'s group-note parts', async () => {
    const { app } = makeApp();
    app.memory.optIn('u');
    await app.memory.addFacts('u', ['likes tea'], 'g1');
    app.memory.setGroupNotePart('g1', 'u', 'the group loves tea');
    const { i, replies } = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'profile' });
    await handleInteraction(i, app);
    const fields = replies[0].embeds[0].data.fields;
    expect(fields.find((f: any) => f.name.startsWith('Fakten')).value).toMatch(/likes tea · Server/);
    expect(fields.find((f: any) => f.name.startsWith('Beiträge')).value).toBe('the group loves tea');
  });

  it('F6: admin commands are hidden from members by default', async () => {
    const { COMMANDS } = await import('../src/commands/defs.js');
    const perms = Object.fromEntries(COMMANDS.map((c: any) => [c.name, c.default_member_permissions]));
    expect([perms.settings, perms.stats, perms.admin]).toEqual(['32', '32', '32']);
    expect(perms.optin).toBeUndefined();
  });

  it('F7: slash replies follow the user\'s Discord language', async () => {
    const { replyLang } = await import('../src/commands/handlers.js');
    expect(replyLang('en-US', 'de')).toBe('en');
    expect(replyLang('de', 'en')).toBe('de');
    expect(replyLang('fr', 'de')).toBe('de');
    expect(replyLang(undefined, 'en')).toBe('en');
  });
});

describe('round-3 review fixes', () => {
  it('F6: a server admin sees only what the user said on that server', async () => {
    const { app } = makeApp({ ownerId: 'boss' });
    app.memory.optIn('v');
    await app.memory.addFacts('v', ['DM secret'], 'dm');
    await app.memory.addFacts('v', ['g2 thing'], 'g2');
    await app.memory.addFacts('v', ['g1 thing'], 'g1');
    const target = { id: 'v', username: 'v' };
    const mod = fakeInteraction({ kind: 'command', userId: 'mod', manageGuild: true, commandName: 'profile', options: { user: target }, guildMembers: ['mod', 'v'] });
    await handleInteraction(mod.i, app);
    const seen = JSON.stringify(mod.replies[0].embeds[0].data);
    expect(seen).toContain('g1 thing');
    expect(seen).not.toMatch(/DM secret|g2 thing/);
    const owner = fakeInteraction({ kind: 'command', userId: 'boss', commandName: 'profile', options: { user: target }, guildMembers: ['boss', 'v'] });
    await handleInteraction(owner.i, app);
    expect(JSON.stringify(owner.replies[0].embeds[0].data)).toMatch(/DM secret/);
  });
});
