import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { ensureSeeded, type RuleCountry, type SeedLanguage } from '../categorize/seed.ts';
import * as schema from './schema.ts';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Default location of the SQL migrations when running from source. */
export const defaultMigrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface OpenDatabaseOptions {
  /** Override when bundled (e.g. Electron resources folder). */
  migrationsFolder?: string;
  /** Insert default categories and rules on a fresh database. Default true. */
  seed?: boolean;
  /** Language for the default category names on a fresh database. Default English. */
  seedLanguage?: SeedLanguage;
  /** Country whose default rules a fresh database gets, besides the common ones (see ruleCountry). */
  seedCountry?: RuleCountry | null;
}

/** Opens (creating if needed) the SQLite database and applies pending migrations. */
export function openDatabase(path: string, opts: OpenDatabaseOptions = {}): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');
    const db = drizzle(sqlite, { schema }) as Db;
    migrate(db, { migrationsFolder: opts.migrationsFolder ?? defaultMigrationsFolder });
    if (opts.seed !== false) ensureSeeded(db, opts.seedLanguage, opts.seedCountry);
    return db;
  } catch (e) {
    // Windows can't move or delete a file that is still open (a failed import removes its copy).
    sqlite.close();
    throw e;
  }
}
