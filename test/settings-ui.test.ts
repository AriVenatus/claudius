import { describe, expect, it } from 'vitest';
import { handleInteraction } from '../src/commands/handlers.js';
import { getSettings } from '../src/settings.js';
import { fakeInteraction } from './discord-fake.js';
import { makeApp } from './helpers.js';

const admin = { userId: 'mod', manageGuild: true };
const footer = (r: any) => r?.embeds?.[0]?.data?.footer?.text ?? '';

describe('every feature command honours its toggle', () => {
  const cases: [string, string, Record<string, unknown>?][] = [
    ['timer', 'timers'], ['stopwatch', 'timers'], ['remind', 'timers'], ['search', 'search'], ['youtube', 'youtube'],
    ['roastme', 'roastme'], ['quiz', 'quiz'], ['poll', 'poll'], ['dice', 'dice'], ['coin', 'dice'], ['pick', 'dice'], ['summary', 'summary'],
  ];
  for (const [command, feature] of cases)
    it(`/${command} is refused when ${feature} is off, and only then`, async () => {
      const { app } = makeApp();
      const off = fakeInteraction({ kind: 'select', ...admin, customId: 'set:features', values: Object.keys(getSettings(app.db, 'g1').features).filter((f) => f !== feature) });
      await handleInteraction(off.i, app);
      const a = fakeInteraction({ kind: 'command', userId: 'u', commandName: command, sub: 'list', options: { action: 'status', options: 'a; b', question: 'q?', when: '5m', text: 'x', query: 'x' } });
      await handleInteraction(a.i, app);
      expect(JSON.stringify(a.replies[0])).toMatch(/ausgeschaltet/);
      // another feature off must not block this command
      const { app: app2 } = makeApp();
      const other = fakeInteraction({ kind: 'select', ...admin, customId: 'set:features', values: [feature] });
      await handleInteraction(other.i, app2);
      const b = fakeInteraction({ kind: 'command', userId: 'u', commandName: command, sub: 'list', options: { action: 'status', options: 'a; b', question: 'q?', when: '5m', text: 'x', query: 'x' } });
      await handleInteraction(b.i, app2);
      expect(JSON.stringify(b.replies[0] ?? '')).not.toMatch(/ausgeschaltet/);
    });
});

describe('/settings modals validate input', () => {
  const submit = async (customId: string, fields: Record<string, string>) => {
    const { app } = makeApp();
    const m = fakeInteraction({ kind: 'modal', ...admin, customId, fields });
    await handleInteraction(m.i, app);
    return { s: getSettings(app.db, 'g1'), reply: m.replies[0] };
  };

  it('daily limit: accepts 2,5 and rejects negative or text', async () => {
    expect((await submit('set:m:limits', { usd: '2,5' })).s.limits.dailyCostUsd).toBe(2.5);
    for (const bad of ['-1', 'viel', '5000']) {
      const r = await submit('set:m:limits', { usd: bad });
      expect(r.s.limits.dailyCostUsd).toBe(1);
      expect(footer(r.reply)).toMatch(/Ungültig/);
    }
  });

  it('time zone must be a real IANA zone', async () => {
    expect((await submit('set:m:tz', { tz: 'America/New_York' })).s.timezone).toBe('America/New_York');
    expect((await submit('set:m:tz', { tz: 'Mars/Olympus' })).s.timezone).toBe('Europe/Berlin');
  });

  it('daily question time is normalised and range-checked', async () => {
    expect((await submit('set:m:dqtime', { time: '7:05' })).s.dailyQuestion.time).toBe('07:05');
    expect((await submit('set:m:dqtime', { time: '24:00' })).s.dailyQuestion.time).toBe('18:00');
    expect((await submit('set:m:dqtime', { time: '12:60' })).s.dailyQuestion.time).toBe('18:00');
  });

  it('model names: all three saved, or none when one is malformed', async () => {
    const ok = await submit('set:m:models', { chat: 'anthropic:claude-sonnet-4-5', gate: 'gpt-5-nano', profile: 'fake' });
    expect(ok.s.ai).toEqual({ chatModel: 'anthropic:claude-sonnet-4-5', gateModel: 'gpt-5-nano', profileModel: 'fake' });
    const bad = await submit('set:m:models', { chat: 'x y', gate: 'a', profile: 'b' });
    expect(bad.s.ai.chatModel).toBe('fake');
    expect(bad.s.ai.gateModel).toBe('fake');
  });

  it('model dropdowns: offer Groq models and save the pick per purpose', async () => {
    const { app } = makeApp();
    const { categoryView } = await import('../src/commands/settingsUi.js');
    const view = JSON.stringify(categoryView(app, 'g1', 'ai', 'de', false).components);
    for (const id of ['set:ai.chatModel', 'set:ai.gateModel', 'set:ai.profileModel']) expect(view).toContain(id);
    expect(view).toContain('groq:llama-3.3-70b-versatile');
    const pick = fakeInteraction({ kind: 'select', ...admin, customId: 'set:ai.gateModel', values: ['groq:llama-3.1-8b-instant'] });
    await handleInteraction(pick.i, app);
    expect(getSettings(app.db, 'g1').ai.gateModel).toBe('groq:llama-3.1-8b-instant');
    expect(getSettings(app.db, 'g1').ai.chatModel).toBe('fake');
  });

  it('persona: saved, and an empty submit resets to the file default', async () => {
    expect((await submit('set:m:persona', { persona: 'Du bist ein Pirat.' })).s.persona).toBe('Du bist ein Pirat.');
    expect((await submit('set:m:persona', { persona: '   ' })).s.persona).toBeNull();
  });

  it('voice selects and the barge-in toggle', async () => {
    const { app } = makeApp();
    for (const [customId, values] of [['set:voice.mode', ['always']], ['set:voice.interjectLevel', ['high']], ['set:language', ['en']]] as const) {
      const x = fakeInteraction({ kind: 'select', ...admin, customId, values: [...values] });
      await handleInteraction(x.i, app);
    }
    const tgl = fakeInteraction({ kind: 'button', ...admin, customId: 'set:toggle:voice.bargeIn' });
    await handleInteraction(tgl.i, app);
    const s = getSettings(app.db, 'g1');
    expect(s.voice).toEqual({ mode: 'always', interjectLevel: 'high', bargeIn: false, voiceDe: 'de-DE-ConradNeural', voiceEn: 'en-US-AndrewNeural', announce: true });
    expect(s.language).toBe('en');
  });

  it('the embeddings switch is owner-only', async () => {
    const { app } = makeApp({ ownerId: 'boss' });
    let switched = 0;
    app.switchEmbedder = async () => ++switched;
    const x = fakeInteraction({ kind: 'button', ...admin, customId: 'set:ai:embed' });
    await handleInteraction(x.i, app);
    expect(switched).toBe(0);
    expect(footer(x.replies[0])).toMatch(/Owner/);
  });
});

describe('limits view shows cost', () => {
  it('today and total, per server, small amounts not rounded to zero', async () => {
    const { categoryView } = await import('../src/commands/settingsUi.js');
    const { guildToday } = await import('../src/llm/index.js');
    const { app } = makeApp();
    const add = (g: string, usd: number, day: string) =>
      app.db.prepare("INSERT INTO usage(guild_id, user_id, model, purpose, input_tokens, output_tokens, cost_usd, day, created_at) VALUES(?, 'u', 'm', 'chat', 1, 1, ?, ?, 0)").run(g, usd, day);
    add('g1', 0.0123, guildToday(app.db, 'g1'));
    add('g1', 2, '2020-01-01');
    add('g2', 5, guildToday(app.db, 'g2')); // other server: not counted
    const text = categoryView(app, 'g1', 'limits', 'en', false).embeds[0].data.description!;
    expect(text).toContain('Cost today: **$0.0123**');
    expect(text).toContain('Cost in total: **$2.01**');
  });
});

describe('DM switch', () => {
  it('only the owner can turn DMs off; then DM commands are refused except privacy ones', async () => {
    const { dmEnabled } = await import('../src/settings.js');
    const { app } = makeApp({ ownerId: 'boss' });
    const notOwner = fakeInteraction({ kind: 'button', ...admin, customId: 'set:dm:toggle' });
    await handleInteraction(notOwner.i, app);
    expect(dmEnabled(app.db)).toBe(true);
    expect(footer(notOwner.replies[0])).toMatch(/Owner/);
    const owner = fakeInteraction({ kind: 'button', userId: 'boss', manageGuild: true, customId: 'set:dm:toggle' });
    await handleInteraction(owner.i, app);
    expect(dmEnabled(app.db)).toBe(false);
    const inDm = (commandName: string) => {
      const f = fakeInteraction({ kind: 'command', userId: 'u', commandName, options: { sides: 6, count: 1 } });
      f.i.guildId = null;
      f.i.guild = null;
      return f;
    };
    const dice = inDm('dice');
    await handleInteraction(dice.i, app);
    expect(JSON.stringify(dice.replies[0])).toMatch(/Direktnachrichten sind bei mir gerade ausgeschaltet/);
    const help = inDm('help');
    await handleInteraction(help.i, app);
    expect(JSON.stringify(help.replies[0])).not.toMatch(/ausgeschaltet/);
    // on a server nothing changes
    const onServer = fakeInteraction({ kind: 'command', userId: 'u', commandName: 'dice', options: { sides: 6, count: 1 } });
    await handleInteraction(onServer.i, app);
    expect(JSON.stringify(onServer.replies[0])).not.toMatch(/Direktnachrichten/);
    await handleInteraction(fakeInteraction({ kind: 'button', userId: 'boss', manageGuild: true, customId: 'set:dm:toggle' }).i, app);
    expect(dmEnabled(app.db)).toBe(true);
  });
});

describe('voice settings (ask 8)', () => {
  it('picks voices from the list, takes a typed Azure name, refuses anything else, toggles the announcement', async () => {
    const { app } = makeApp();
    const pick = fakeInteraction({ kind: 'select', ...admin, customId: 'set:voice.voiceDe', values: ['de-DE-KatjaNeural'] });
    await handleInteraction(pick.i, app);
    expect(getSettings(app.db, 'g1').voice.voiceDe).toBe('de-DE-KatjaNeural');
    const view = JSON.stringify(pick.replies[0]);
    expect(view).toContain('de-DE-KatjaNeural');
    expect(view).toContain('speech.microsoft.com/portal/voicegallery');

    const custom = fakeInteraction({ kind: 'modal', ...admin, customId: 'set:m:voices', fields: { de: 'de-DE-FlorianMultilingualNeural', en: 'en-GB-RyanNeural' } });
    await handleInteraction(custom.i, app);
    expect(getSettings(app.db, 'g1').voice).toMatchObject({ voiceDe: 'de-DE-FlorianMultilingualNeural', voiceEn: 'en-GB-RyanNeural' });

    const bad = fakeInteraction({ kind: 'modal', ...admin, customId: 'set:m:voices', fields: { de: "x'><speak>", en: 'en-GB-RyanNeural' } });
    await handleInteraction(bad.i, app);
    expect(getSettings(app.db, 'g1').voice.voiceDe).toBe('de-DE-FlorianMultilingualNeural');
    expect(footer(bad.replies[0])).toMatch(/kein passender Azure-Stimmenname/);

    const tgl = fakeInteraction({ kind: 'button', ...admin, customId: 'set:toggle:voice.announce' });
    await handleInteraction(tgl.i, app);
    expect(getSettings(app.db, 'g1').voice.announce).toBe(false);
  });

  it('the English settings page names the voices too', async () => {
    const { categoryView } = await import('../src/commands/settingsUi.js');
    const { app } = makeApp();
    const text = categoryView(app, 'g1', 'voice', 'en', false).embeds[0].data.description!;
    expect(text).toContain('English voice: Andrew · male · US');
    expect(text).toContain('Announcement on join');
  });
});
