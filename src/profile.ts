import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getMeta, setMeta, type DB } from './db/index.js';
import { DEFAULTS } from './settings.js';

const DIR = fileURLToPath(new URL('../config/profile/', import.meta.url));
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

interface ProfileUser {
  edit(data: { username?: string; avatar?: Buffer; banner?: Buffer }): Promise<unknown>;
}

/** banner.de.png before banner.png: the account is global, so it follows the default language in defaults.json. */
function image(dir: string, base: string, lang: string): Buffer | undefined {
  for (const name of [`${base}.${lang}`, base]) {
    const ext = IMAGE_EXT.find((e) => existsSync(`${dir}${name}.${e}`));
    if (ext) return readFileSync(`${dir}${name}.${ext}`);
  }
}

/**
 * Applies config/profile/name.txt, avatar.* and banner.* (or banner.<lang>.*) to the bot account.
 * Only fields that changed since the last successful sync are sent: Discord rate-limits
 * username changes hard (about 2 per hour), so a restart must not resend them.
 */
export async function syncProfile(db: DB, user: ProfileUser, dir = DIR, lang: string = DEFAULTS.language): Promise<string[]> {
  const wanted = {
    username: existsSync(`${dir}name.txt`) ? readFileSync(`${dir}name.txt`, 'utf8').trim() || undefined : undefined,
    avatar: image(dir, 'avatar', lang),
    banner: image(dir, 'banner', lang),
  };
  const changed: string[] = [];
  for (const [field, value] of Object.entries(wanted)) {
    if (value === undefined) continue;
    const hash = createHash('sha256').update(value).digest('hex');
    if (getMeta(db, `profile:${field}`) === hash) continue;
    try {
      await user.edit({ [field]: value });
      setMeta(db, `profile:${field}`, hash);
      changed.push(field);
    } catch (e) {
      console.error(`could not set bot ${field} (kept the old one, retries on next start):`, (e as Error).message);
    }
  }
  return changed;
}
