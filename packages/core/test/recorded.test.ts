import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assignDedupeKeys, mapTransaction } from '../src/sync/normalize.ts';
import { pickBalance } from '../src/sync/balances.ts';

/**
 * Runs against responses recorded from real banks with `pnpm cli sync --record`
 * (redacted, gitignored). Skipped when there are none.
 */
const dir = fileURLToPath(new URL('./fixtures/recorded', import.meta.url));
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
const load = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));

describe.skipIf(files.length === 0)('recorded bank responses', () => {
  const txFiles = files.filter((f) => f.includes('transactions'));
  const balFiles = files.filter((f) => f.includes('balances'));

  it.each(txFiles)('%s: every transaction maps and gets a unique key', (f) => {
    const page = load(f);
    const mapped = page.transactions.filter((t: any) => ['BOOK', 'PDNG'].includes(t.status)).map(mapTransaction);
    for (const m of mapped) {
      expect(Number.isSafeInteger(m.amountCents)).toBe(true);
      expect(m.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const keys = assignDedupeKeys('acc', mapped).map((k) => k.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(balFiles)('%s: a balance can be picked', (f) => {
    expect(pickBalance(load(f).balances)).not.toBeNull();
  });
});
