import { statSync } from 'node:fs';
import { asc } from 'drizzle-orm';
import { getSetting, setSetting } from '../settings.ts';
import type { Db } from './client.ts';
import { inspectDatabaseFile } from './import.ts';
import { connections, syncLog } from './schema.ts';

/** Remind after this many days without a backup. */
export const BACKUP_REMINDER_DAYS = 30;
const LAST_BACKUP_KEY = 'backup.last';

export interface LastBackup {
  at: string;
  path: string;
  bytes: number;
}

export interface BackupStatus {
  last: LastBackup | null;
  /** Days since the last backup, or since the app started being used if there's none. */
  daysSince: number | null;
  /** Time to remind the user. */
  due: boolean;
}

/**
 * Writes a consistent copy of the live database to `dest` with SQLite's online backup (safe while
 * the app keeps using it, WAL included), checks the copy opens as a Finanzas database, and records it.
 */
export async function backupDatabase(db: Db, dest: string, migrationsFolder: string, now = new Date()): Promise<LastBackup> {
  await db.$client.backup(dest);
  inspectDatabaseFile(dest, migrationsFolder); // throws if the copy isn't readable
  const last: LastBackup = { at: now.toISOString(), path: dest, bytes: statSync(dest).size };
  setSetting(db, LAST_BACKUP_KEY, last);
  return last;
}

export function backupStatus(db: Db, now = new Date()): BackupStatus {
  const last = getSetting<LastBackup>(db, LAST_BACKUP_KEY) ?? null;
  // Without any backup, count from when the app started holding data worth backing up.
  const since =
    last?.at ??
    db.select({ at: connections.createdAt }).from(connections).orderBy(asc(connections.createdAt)).limit(1).get()?.at ??
    db.select({ at: syncLog.startedAt }).from(syncLog).orderBy(asc(syncLog.startedAt)).limit(1).get()?.at ??
    null;
  if (!since) return { last, daysSince: null, due: false };
  const daysSince = Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000);
  return { last, daysSince, due: daysSince >= BACKUP_REMINDER_DAYS };
}
