import { asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { accounts, connections, settings, syncLog, type Account, type Connection, type SyncLogEntry } from '../db/schema.ts';
import { OWNER_NAMES_SETTING, setOwnerNames } from '../transfers/detect.ts';

export interface ConnectionWithAccounts extends Connection {
  accounts: Account[];
  /** Message of the latest sync attempt if it failed, else null. */
  lastError: string | null;
}

/** Banks with their accounts, ordered by bank name; plus the latest sync error per bank. */
export function listConnections(db: Db): ConnectionWithAccounts[] {
  const accs = db.select().from(accounts).orderBy(asc(accounts.createdAt)).all();
  return db
    .select()
    .from(connections)
    .orderBy(asc(connections.aspspName))
    .all()
    .map((c) => {
      const last = db.select().from(syncLog).where(eq(syncLog.connectionId, c.id)).orderBy(desc(syncLog.id)).limit(1).get();
      return {
        ...c,
        accounts: accs.filter((a) => a.connectionId === c.id),
        lastError: last?.status === 'error' ? (last.message ?? 'Error desconocido') : null,
      };
    });
}

export function updateAccount(
  db: Db,
  id: string,
  patch: Partial<Pick<Account, 'displayName' | 'includeInTotals' | 'hidden'>>,
): void {
  const clean = { ...patch };
  if (clean.displayName !== undefined) clean.displayName = clean.displayName?.trim() || null;
  db.update(accounts).set(clean).where(eq(accounts.id, id)).run();
}

export interface SyncLogRow extends SyncLogEntry {
  aspspName: string | null;
  accountName: string | null;
}

export function listSyncLog(db: Db, limit = 200): SyncLogRow[] {
  return db
    .select({ log: syncLog, aspspName: connections.aspspName, accountName: accounts.name, displayName: accounts.displayName })
    .from(syncLog)
    .leftJoin(connections, eq(syncLog.connectionId, connections.id))
    .leftJoin(accounts, eq(syncLog.accountId, accounts.id))
    .orderBy(desc(syncLog.id))
    .limit(limit)
    .all()
    .map((r) => ({ ...r.log, aspspName: r.aspspName, accountName: r.displayName ?? r.accountName }));
}

/** Names used to recognise transfers to oneself: holder names from linked accounts + configured ones. */
export function getOwnerNames(db: Db): { detected: string[]; configured: string[] } {
  const detected = [...new Set(db.select({ n: accounts.name }).from(accounts).all().map((r) => r.n).filter((n): n is string => !!n?.trim()))];
  const v = db.select().from(settings).where(eq(settings.key, OWNER_NAMES_SETTING)).get()?.value;
  return { detected, configured: Array.isArray(v) ? (v as string[]) : [] };
}

export { setOwnerNames };
