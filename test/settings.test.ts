import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db/index.js';
import { LOCALES } from '../src/i18n.js';
import { chatAllowed, isAdmin } from '../src/permissions.js';
import { DEFAULTS, getSettings, setSetting } from '../src/settings.js';
import { readFileSync, readdirSync } from 'node:fs';

describe('settings store', () => {
  it('defaults, per-guild isolation and persistence', () => {
    const db = openDb(':memory:');
    expect(getSettings(db, 'a')).toEqual(DEFAULTS);
    setSetting(db, 'a', 'features.quiz', false);
    setSetting(db, 'a', 'language', 'en');
    expect(getSettings(db, 'a').features.quiz).toBe(false);
    expect(getSettings(db, 'a').features.poll).toBe(true);
    expect(getSettings(db, 'b').features.quiz).toBe(true);
    expect(getSettings(db, 'b').language).toBe('de');
  });

  it('rejects unknown paths and wrong types', () => {
    const db = openDb(':memory:');
    expect(() => setSetting(db, 'a', 'features.nope', true)).toThrow(/unknown/);
    expect(() => setSetting(db, 'a', 'nope.x', true)).toThrow(/unknown/);
    expect(() => setSetting(db, 'a', 'limits.dailyCostUsd', '5')).toThrow(/bad type/);
    expect(() => setSetting(db, 'a', 'persona', 5)).toThrow(/bad type/);
    setSetting(db, 'a', 'persona', 'x');
    setSetting(db, 'a', 'persona', null);
    expect(getSettings(db, 'a').persona).toBeNull();
  });

  it('new default keys appear for guilds saved before they existed', () => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO guild_settings VALUES('old', ?)").run(JSON.stringify({ language: 'en', features: { quiz: false } }));
    const s = getSettings(db, 'old');
    expect(s.language).toBe('en');
    expect(s.features.quiz).toBe(false);
    expect(s.features.summary).toBe(true);
    expect(s.limits.dailyCostUsd).toBe(DEFAULTS.limits.dailyCostUsd);
  });
});

describe('permissions', () => {
  const s = { ...DEFAULTS, permissions: { ...DEFAULTS.permissions, adminRoleId: 'role-admin', allowedChannels: [] } };
  it('owner, admin role and Manage Server are admins; others are not', () => {
    expect(isAdmin({ userId: 'own', roleIds: [], manageGuild: false }, s, 'own')).toBe(true);
    expect(isAdmin({ userId: 'x', roleIds: ['role-admin'], manageGuild: false }, s, 'own')).toBe(true);
    expect(isAdmin({ userId: 'x', roleIds: [], manageGuild: true }, s, 'own')).toBe(true);
    expect(isAdmin({ userId: 'x', roleIds: ['other'], manageGuild: false }, s, 'own')).toBe(false);
    expect(isAdmin({ userId: 'x', roleIds: [], manageGuild: false }, DEFAULTS, undefined)).toBe(false);
  });

  it('mute and channel allowlist', () => {
    expect(chatAllowed({ ...DEFAULTS, mutedUntil: 2000 }, 'c', 1000)).toBe('muted');
    expect(chatAllowed({ ...DEFAULTS, mutedUntil: 500 }, 'c', 1000)).toBe('ok');
    const only = { ...DEFAULTS, permissions: { ...DEFAULTS.permissions, adminRoleId: null, allowedChannels: ['c1'] } };
    expect(chatAllowed(only, 'c2')).toBe('channel');
    expect(chatAllowed(only, 'c1')).toBe('ok');
  });
});

describe('i18n', () => {
  it('de and en have the same keys', () => {
    expect(Object.keys(LOCALES.de).sort()).toEqual(Object.keys(LOCALES.en).sort());
  });

  it('every literal key used in the code exists', () => {
    const files = ['src/bot.ts', ...readdirSync('src/commands').map((f) => `src/commands/${f}`)];
    const code = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    const used = [...code.matchAll(/t\((?:lang|L|s\.language|lang\(\)), '([\w.]+)'/g)].map((m) => m[1]);
    const ternary = [...code.matchAll(/'((?:forget|timer|sw|admin|coin|quiz)\.[\w]+)'/g)].map((m) => m[1]);
    const missing = [...used, ...ternary].filter((k) => !(k in LOCALES.en));
    expect(missing).toEqual([]);
    expect(used.length).toBeGreaterThan(40);
  });
});

describe('formatting helpers', () => {
  it('language names and money per locale', async () => {
    const { languageName, usd } = await import('../src/i18n.js');
    expect(languageName('de', 'de')).toBe('Deutsch');
    expect(languageName('en', 'de')).toBe('Englisch');
    expect(languageName('German', 'en')).toBe('German');
    expect(usd(1, 'de')).toBe('1,00\u00a0$');
    expect(usd(1, 'en')).toBe('$1.00');
    expect(usd(0.00123, 'de', 4)).toBe('0,0012\u00a0$');
  });
});
