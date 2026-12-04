import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type DB = Database.Database;

const schema = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');

/**
 * Schema changes after the first release. schema.sql stays frozen as version 1 once released; entry n here
 * upgrades to version n + 2 (new tables, ALTER TABLE ...).
 * Append only, never edit a shipped entry.
 */
const MIGRATIONS: string[] = [];

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(schema);
  let version = db.pragma('user_version', { simple: true }) as number;
  if (version === 0) version = 1;
  for (; version - 1 < MIGRATIONS.length; version++) db.transaction(() => db.exec(MIGRATIONS[version - 1]))();
  db.pragma(`user_version = ${version}`);
  return db;
}

export function getMeta(db: DB, key: string): string | undefined {
  return (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
