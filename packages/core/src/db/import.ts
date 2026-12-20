import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from './client.ts';
import { assertSafeSchema, checkImportedData, resetDeviceSettings } from './import-checks.ts';
import { CodedError } from '../util/coded.ts';

export interface DatabaseFileInfo {
  transactions: number;
  accounts: number;
  connections: number;
  /** Date of the newest transaction, or null. */
  newestDate: string | null;
}

const REQUIRED_TABLES = ['__drizzle_migrations', 'transactions', 'accounts', 'connections', 'categories', 'rules'];

function knownMigrations(migrationsFolder: string): number {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: unknown[] };
  return journal.entries.length;
}

/**
 * Checks that `path` is a Finanzas database this version can open, without modifying it.
 * Throws a user-facing (Spanish) error otherwise.
 */
export function inspectDatabaseFile(path: string, migrationsFolder: string): DatabaseFileInfo {
  let db: Database.Database;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
  } catch {
    throw new CodedError('errors.import.cantOpen');
  }
  try {
    let tables: string[];
    try {
      tables = (db.prepare(`select name from sqlite_master where type = 'table'`).all() as { name: string }[]).map((r) => r.name);
    } catch {
      throw new CodedError('errors.import.notADatabase');
    }
    if (!REQUIRED_TABLES.every((t) => tables.includes(t))) {
      throw new CodedError('errors.import.notFinanzas');
    }
    assertSafeSchema(db);
    const check = db.pragma('quick_check', { simple: true });
    if (check !== 'ok') throw new CodedError('errors.import.corrupt');

    const applied = (db.prepare('select count(*) n from __drizzle_migrations').get() as { n: number }).n;
    if (applied > knownMigrations(migrationsFolder)) {
      throw new CodedError('errors.import.newerVersion');
    }
    const n = (table: string) => (db.prepare(`select count(*) n from ${table}`).get() as { n: number }).n;
    const newest = db.prepare('select max(date) d from transactions').get() as { d: string | null };
    return { transactions: n('transactions'), accounts: n('accounts'), connections: n('connections'), newestDate: newest.d };
  } finally {
    db.close();
  }
}

/**
 * Replaces the database at `dest` with a copy of `src`, after validating it.
 * The current database is kept as `<name>.before-import-<timestamp>.db` next to it.
 * The caller must have closed its connection to `dest`. The copy is migrated and its contents checked
 * before it replaces anything, so a file that fails leaves the current database as it was.
 * Uses SQLite's online backup, so a source with pending WAL data is copied consistently.
 */
export async function importDatabaseFile(
  src: string,
  dest: string,
  migrationsFolder: string,
  now = new Date(),
): Promise<{ info: DatabaseFileInfo; previousBackup: string | null }> {
  const info = inspectDatabaseFile(src, migrationsFolder);

  const tmp = `${dest}.importing`;
  const removeTmp = () => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${tmp}${suffix}`, { force: true });
  };
  removeTmp();
  let previousBackup: string | null = null;
  try {
    const source = new Database(src, { readonly: true });
    try {
      await source.backup(tmp);
    } finally {
      source.close();
    }
    // The copy is what will be used, so it's checked too, before anything writes to it.
    inspectDatabaseFile(tmp, migrationsFolder);
    prepareCopy(tmp, dest, migrationsFolder);

    if (existsSync(dest)) {
      const stamp = now.toISOString().replace(/[:.]/g, '-');
      previousBackup = dest.replace(/(\.db)?$/, `.before-import-${stamp}.db`);
      const current = new Database(dest, { readonly: true });
      try {
        await current.backup(previousBackup);
      } finally {
        current.close();
      }
    }
    for (const suffix of ['-wal', '-shm']) rmSync(`${dest}${suffix}`, { force: true });
    renameSync(tmp, dest);
  } finally {
    removeTmp();
  }
  return { info, previousBackup };
}

/** Brings the copy up to this version's schema, checks its contents and drops settings that belong to a device. */
function prepareCopy(tmp: string, dest: string, migrationsFolder: string): void {
  try {
    const db = openDatabase(tmp, { migrationsFolder });
    try {
      checkImportedData(db.$client);
      resetDeviceSettings(db, dest);
    } finally {
      db.$client.close();
    }
  } catch (e) {
    if (e instanceof CodedError) throw e;
    throw new CodedError('errors.import.corrupt');
  }
}
