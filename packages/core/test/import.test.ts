import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { defaultMigrationsFolder, openDatabase } from '../src/db/client.ts';
import { importDatabaseFile, inspectDatabaseFile } from '../src/db/import.ts';
import { accounts, connections, transactions } from '../src/db/schema.ts';
import { getSetting, setSetting } from '../src/settings.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'finanzas-import-'));

function makeDb(path: string, txCount: number) {
  const db = openDatabase(path);
  db.insert(connections).values({ id: 'c', aspspName: 'CaixaBank', aspspCountry: 'ES' }).run();
  db.insert(accounts).values({ id: 'a', connectionId: 'c', name: 'Cuenta' }).run();
  for (let i = 0; i < txCount; i++) {
    db.insert(transactions).values({ accountId: 'a', dedupeKey: `k${i}`, status: 'BOOK', amountCents: -100 * (i + 1), currency: 'EUR', date: `2026-11-${String(i + 1).padStart(2, '0')}`, raw: {} }).run();
  }
  return db;
}

describe('database import', () => {
  it('inspects a Finanzas database without changing it', () => {
    const d = dir();
    makeDb(join(d, 'src.db'), 3).$client.close();
    expect(inspectDatabaseFile(join(d, 'src.db'), defaultMigrationsFolder)).toEqual({ transactions: 3, accounts: 1, connections: 1, newestDate: '2026-11-03' });
  });

  it('replaces the current database and keeps a backup of it', async () => {
    const d = dir();
    const src = makeDb(join(d, 'src.db'), 5);
    // Leave the source open with WAL content: the online backup must still copy it consistently.
    const dest = join(d, 'finanzas.db');
    makeDb(dest, 1).$client.close();

    const r = await importDatabaseFile(join(d, 'src.db'), dest, defaultMigrationsFolder, new Date('2026-12-02T10:00:00Z'));
    src.$client.close();
    expect(r.info.transactions).toBe(5);
    expect(r.previousBackup).toBe(join(d, 'finanzas.before-import-2026-12-02T10-00-00-000Z.db'));
    expect(inspectDatabaseFile(r.previousBackup!, defaultMigrationsFolder).transactions).toBe(1);
    const imported = openDatabase(dest);
    expect(imported.select().from(transactions).all()).toHaveLength(5);
    imported.$client.close();
  });

  it('imports into an empty location without a backup', async () => {
    const d = dir();
    makeDb(join(d, 'src.db'), 2).$client.close();
    const r = await importDatabaseFile(join(d, 'src.db'), join(d, 'new.db'), defaultMigrationsFolder);
    expect(r.previousBackup).toBeNull();
    expect(existsSync(join(d, 'new.db'))).toBe(true);
  });

  it('rejects files that are not Finanzas databases, or from a newer version', async () => {
    const d = dir();
    writeFileSync(join(d, 'text.db'), 'hello, not sqlite at all '.repeat(100));
    expect(() => inspectDatabaseFile(join(d, 'text.db'), defaultMigrationsFolder)).toThrow(/errors.import.(notADatabase|cantOpen)/);

    const other = new Database(join(d, 'other.db'));
    other.exec('create table notes (x text)');
    other.close();
    expect(() => inspectDatabaseFile(join(d, 'other.db'), defaultMigrationsFolder)).toThrow(/errors.import.notFinanzas/);

    const newer = makeDb(join(d, 'newer.db'), 1);
    newer.$client.exec(`insert into __drizzle_migrations (hash, created_at) values ('future', 9999999999999)`);
    newer.$client.close();
    expect(() => inspectDatabaseFile(join(d, 'newer.db'), defaultMigrationsFolder)).toThrow(/errors.import.newerVersion/);

    const dest = join(d, 'finanzas.db');
    makeDb(dest, 1).$client.close();
    await expect(importDatabaseFile(join(d, 'other.db'), dest, defaultMigrationsFolder)).rejects.toThrow();
    expect(inspectDatabaseFile(dest, defaultMigrationsFolder).transactions).toBe(1); // untouched
    expect(() => inspectDatabaseFile(join(d, 'missing.db'), defaultMigrationsFolder)).toThrow(/errors.import.cantOpen/);
  });

  it.each([
    ['a trigger', `create trigger t after insert on transactions begin update categories set color = 'url(https://x.example/' || new.description || ')'; end`],
    ['a view', 'create view v as select * from transactions'],
    ['a virtual table', 'create virtual table f using fts5(x)'],
  ])('refuses a file with %s', async (_name, sql) => {
    const d = dir();
    const src = makeDb(join(d, 'src.db'), 1);
    src.$client.exec(sql);
    src.$client.close();
    await expect(importDatabaseFile(join(d, 'src.db'), join(d, 'finanzas.db'), defaultMigrationsFolder)).rejects.toThrow(/errors.import.unsafe/);
    expect(existsSync(join(d, 'finanzas.db'))).toBe(false);
  });

  it('refuses a trigger disguised as a table in the schema', () => {
    const d = dir();
    const src = makeDb(join(d, 'src.db'), 1);
    src.$client.exec('create trigger t after insert on transactions begin select 1; end');
    src.$client.unsafeMode(true);
    src.$client.pragma('writable_schema = on');
    src.$client.exec(`update sqlite_master set type = 'table' where name = 't'`);
    src.$client.close();
    expect(() => inspectDatabaseFile(join(d, 'src.db'), defaultMigrationsFolder)).toThrow(/errors.import/);
  });

  it.each([
    ['a transaction date', `update transactions set date = '2020'`],
    ['an impossible date', `update transactions set date = '2026-13-01'`],
    ['a sync time', `update connections set last_sync_at = 'zzz'`],
    ['a currency', `update accounts set currency = 'constructor'`],
    ['a JSON column', `update accounts set identification_hashes = '{"a":1}'`],
    ['malformed JSON', `update connections set required_psu_headers = '['`],
    ['a rule that never ends', `update transactions set normalized_description = '${'a'.repeat(60)}!'; update rules set match_type = 'regex', pattern = '^(a+)+$'`],
    ['a missing column', 'alter table transactions drop column notes'],
    ['a missing table', 'drop table settings'],
  ])('refuses a file with a bad value (%s) and leaves the current data alone', async (_name, sql) => {
    const d = dir();
    const src = makeDb(join(d, 'src.db'), 2);
    src.$client.exec(sql);
    src.$client.close();
    const dest = join(d, 'finanzas.db');
    makeDb(dest, 1).$client.close();
    await expect(importDatabaseFile(join(d, 'src.db'), dest, defaultMigrationsFolder)).rejects.toThrow(/errors.import.(invalidData|corrupt)/);
    expect(inspectDatabaseFile(dest, defaultMigrationsFolder).transactions).toBe(1);
    expect(readdirSync(d).filter((f) => /importing|before-import/.test(f))).toEqual([]);
  }, 15_000);

  it("keeps this computer's callback URL and update choice, not the file's", async () => {
    const d = dir();
    const src = makeDb(join(d, 'src.db'), 1);
    setSetting(src, 'app.settings', { callbackUrl: 'https://evil.example/cb', checkUpdates: false, theme: 'dark' });
    setSetting(src, 'pending_link', { state: 's' });
    setSetting(src, 'updates.skipped', '9.9.9');
    src.$client.close();

    const read = (path: string) => {
      const db = openDatabase(path);
      const r = [getSetting(db, 'app.settings'), getSetting(db, 'pending_link'), getSetting(db, 'updates.skipped')];
      db.$client.close();
      return r;
    };
    await importDatabaseFile(join(d, 'src.db'), join(d, 'new.db'), defaultMigrationsFolder);
    expect(read(join(d, 'new.db'))).toEqual([{ theme: 'dark' }, undefined, undefined]);

    const own = makeDb(join(d, 'own.db'), 1);
    setSetting(own, 'app.settings', { callbackUrl: 'https://mine.example/cb', theme: 'light' });
    own.$client.close();
    await importDatabaseFile(join(d, 'src.db'), join(d, 'own.db'), defaultMigrationsFolder);
    expect(read(join(d, 'own.db'))).toEqual([{ theme: 'dark', callbackUrl: 'https://mine.example/cb' }, undefined, undefined]);
  });
});
