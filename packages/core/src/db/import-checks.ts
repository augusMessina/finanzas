import { existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import Database from 'better-sqlite3';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { getSetting, setSetting } from '../settings.ts';
import { normalizeText } from '../sync/normalize.ts';
import { CodedError } from '../util/coded.ts';
import { isCalendarDate } from '../util/dates.ts';
import type { Db } from './client.ts';
import * as schema from './schema.ts';

/**
 * Checks for a database file that comes from outside: it may be damaged, or made to do harm.
 * The app trusts what's in its own database, so these run before a file becomes it.
 */

/**
 * Only plain tables and indexes. A trigger would keep running on every later sync, and Finanzas
 * never creates one (nor views or virtual tables). Goes by the SQL as well as the type, because
 * SQLite runs the SQL whatever the type column says.
 */
export function assertSafeSchema(db: Database.Database): void {
  const objects = db.prepare('select type, sql from sqlite_master').all() as { type: string; sql: string | null }[];
  const plain = (o: { type: string; sql: string | null }) =>
    (o.type === 'table' || o.type === 'index') && (o.sql == null || /^create\s+(table|index|unique\s+index)\s/i.test(o.sql));
  if (!objects.every(plain)) throw new CodedError('errors.import.unsafe');
}

/** [table, column] of every calendar day, timestamp and currency the app does arithmetic or formatting with. */
const DAYS = [['transactions', 'date'], ['balance_snapshots', 'date'], ['asset_valuations', 'date'], ['asset_trades', 'date'], ['asset_prices', 'date'], ['fx_rates', 'date']] as const;
const TIMES = [['connections', 'valid_until'], ['connections', 'backoff_until'], ['connections', 'last_sync_at'], ['connections', 'last_successful_sync_at'], ['connections', 'created_at'], ['accounts', 'last_successful_sync_at'], ['sync_log', 'started_at']] as const;
const CURRENCIES = [['accounts', 'currency'], ['transactions', 'currency'], ['manual_assets', 'currency'], ['asset_prices', 'currency'], ['fx_rates', 'currency']] as const;
/** JSON columns and the types each can hold (null: any). */
const JSON_COLUMNS = [['connections', 'required_psu_headers', ['array', 'null']], ['accounts', 'identification_hashes', ['array']], ['transactions', 'raw', null], ['settings', 'value', null]] as const;

/** Checks a database already migrated to this version: its columns, and values that would break a screen or the start. */
export function checkImportedData(db: Database.Database): void {
  const fail = () => {
    throw new CodedError('errors.import.invalidData');
  };
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const { name, columns } = getTableConfig(table);
    const present = new Set((db.pragma(`table_info(${name})`) as { name: string }[]).map((c) => c.name));
    if (!columns.every((c) => present.has(c.name))) fail();
  }
  const distinct = (table: string, column: string) =>
    db.prepare(`select distinct ${column} from ${table} where ${column} is not null`).pluck().all();
  for (const [t, c] of DAYS) if (!distinct(t, c).every(isCalendarDate)) fail();
  for (const [t, c] of TIMES) if (!distinct(t, c).every((v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)))) fail();
  for (const [t, c] of CURRENCIES) if (!distinct(t, c).every((v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v))) fail();
  for (const [t, c, types] of JSON_COLUMNS) {
    const found = db.prepare(`select distinct case when json_valid(${c}) then json_type(${c}) end from ${t} where ${c} is not null`).pluck().all() as (string | null)[];
    if (!found.every((type) => type != null && (types == null || (types as readonly string[]).includes(type)))) fail();
  }
  if (!rulesFinish(db)) fail();
}

/** Far more than any real set of rules takes. */
const RULES_TIMEOUT_MS = 5_000;

/**
 * Whether the file's regular expressions get through its own transactions in a reasonable time.
 * Some patterns take practically forever on some texts, and rules run on every start. `vm` is
 * here only for its time limit, the one way to stop a regular expression.
 */
function rulesFinish(db: Database.Database): boolean {
  const patterns = db.prepare(`select distinct pattern from rules where match_type = 'regex'`).pluck().all() as string[];
  if (!patterns.length) return true;
  const texts = [
    ...(db.prepare('select distinct normalized_description from transactions').pluck().all() as (string | null)[]),
    ...(db.prepare('select distinct counterparty_name from transactions').pluck().all() as (string | null)[]).map((n) => n && normalizeText(n)),
  ].filter((s) => !!s);
  try {
    runInNewContext(
      `{
        const list = texts;
        for (const p of patterns) {
          let re;
          try { re = new RegExp(p, 'i'); } catch { continue; } // skipped when applied, too
          for (const s of list) re.test(s);
        }
      }`,
      { patterns, texts },
      { timeout: RULES_TIMEOUT_MS },
    );
    return true;
  } catch {
    return false;
  }
}

const APP_SETTINGS = 'app.settings';

/**
 * Where the bank sends its codes and whether the app looks for updates are decisions for this
 * computer: they stay as they are here (`current`), or go back to the default. A link in
 * progress or a skipped version don't come along either.
 */
export function resetDeviceSettings(db: Db, current: string): void {
  const imported = asObject(getSetting(db, APP_SETTINGS));
  const own = currentAppSettings(current);
  for (const key of ['callbackUrl', 'checkUpdates']) {
    delete imported[key];
    if (key in own) imported[key] = own[key];
  }
  setSetting(db, APP_SETTINGS, imported);
  db.$client.prepare(`delete from settings where key in ('pending_link', 'updates.skipped')`).run();
}

function currentAppSettings(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const db = new Database(path, { readonly: true });
  try {
    return asObject(JSON.parse(db.prepare('select value from settings where key = ?').pluck().get(APP_SETTINGS) as string));
  } catch {
    return {}; // nothing saved yet
  } finally {
    db.close();
  }
}

const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {});
