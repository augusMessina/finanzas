import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultMigrationsFolder, openDatabase } from '../src/db/client.ts';
import { categories } from '../src/db/schema.ts';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A copy of the migrations folder that stops before `tag`. */
function migrationsBefore(tag: string): string {
  const out = join(dir, 'drizzle');
  cpSync(defaultMigrationsFolder, out, { recursive: true });
  const journalPath = join(out, 'meta/_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag === tag));
  writeFileSync(journalPath, JSON.stringify(journal));
  return out;
}

describe('0003_category_seed_key', () => {
  it('gives the Spanish default categories of older databases their seed key', () => {
    dir = mkdtempSync(join(tmpdir(), 'finanzas-mig-'));
    const path = join(dir, 'finanzas.db');
    const old = openDatabase(path, { migrationsFolder: migrationsBefore('0003_category_seed_key'), seed: false });
    old.$client.exec(`INSERT INTO categories (name, kind) VALUES ('Nómina', 'income'), ('Bizum', 'expense'), ('Mi categoría', 'expense')`);
    old.$client.close();

    const db = openDatabase(path, { seed: false });
    const rows = db.select({ name: categories.name, seedKey: categories.seedKey }).from(categories).orderBy(asc(categories.id)).all();
    expect(rows).toEqual([
      { name: 'Nómina', seedKey: 'salary' },
      { name: 'Bizum', seedKey: 'bizum' },
      { name: 'Mi categoría', seedKey: null },
    ]);
    db.$client.close();
  });
});
