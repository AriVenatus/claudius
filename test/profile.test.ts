import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { syncProfile } from '../src/profile.js';
import { makeApp } from './helpers.js';

test('bot profile: sends only changed fields, retries failed ones', async () => {
  const { db } = makeApp();
  const dir = mkdtempSync(join(tmpdir(), 'profile-')) + '/';
  writeFileSync(dir + 'name.txt', 'Claudius\n');
  writeFileSync(dir + 'avatar.png', 'img1');
  const calls: string[][] = [];
  let failBanner = true;
  const user = {
    async edit(d: object) {
      if ('banner' in d && failBanner) throw new Error('rate limited');
      calls.push(Object.keys(d));
    },
  };
  expect(await syncProfile(db, user, dir)).toEqual(['username', 'avatar']);
  expect(await syncProfile(db, user, dir)).toEqual([]); // restart: nothing resent
  writeFileSync(dir + 'avatar.png', 'img2');
  writeFileSync(dir + 'banner.gif', 'gif');
  expect(await syncProfile(db, user, dir)).toEqual(['avatar']); // banner failed, not marked done
  failBanner = false;
  expect(await syncProfile(db, user, dir)).toEqual(['banner']);
  expect(calls).toEqual([['username'], ['avatar'], ['avatar'], ['banner']]);
  writeFileSync(dir + 'banner.en.png', 'en');
  expect(await syncProfile(db, user, dir, 'de')).toEqual([]); // no banner.de.*: keeps banner.gif
  expect(await syncProfile(db, user, dir, 'en')).toEqual(['banner']); // language version wins
});
