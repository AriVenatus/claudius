import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getMeta, setMeta, type DB } from './db/index.js';

const DIR = fileURLToPath(new URL('../config/profile/', import.meta.url));
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

interface ProfileUser {
  edit(data: { username?: string; avatar?: Buffer; banner?: Buffer }): Promise<unknown>;
}

function image(dir: string, base: string): Buffer | undefined {
  const ext = IMAGE_EXT.find((e) => existsSync(`${dir}${base}.${e}`));
  return ext ? readFileSync(`${dir}${base}.${ext}`) : undefined;
}

/**
 * Applies config/profile/name.txt, avatar.* and banner.* to the bot account.
 * Only fields that changed since the last successful sync are sent: Discord rate-limits
 * username changes hard (about 2 per hour), so a restart must not resend them.
 */
export async function syncProfile(db: DB, user: ProfileUser, dir = DIR): Promise<string[]> {
  const wanted = {
    username: existsSync(`${dir}name.txt`) ? readFileSync(`${dir}name.txt`, 'utf8').trim() || undefined : undefined,
    avatar: image(dir, 'avatar'),
    banner: image(dir, 'banner'),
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
