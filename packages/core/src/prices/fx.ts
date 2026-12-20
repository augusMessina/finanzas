import { and, asc, desc, eq, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { assetPrices, fxRates, manualAssets } from '../db/schema.ts';
import { addDays, utcDate } from '../util/dates.ts';
import { isConvertible, majorCurrency } from './currencies.ts';

/** `rate`: how much of the currency one euro buys. */
export interface FxRate {
  date: string;
  rate: number;
}

export interface RateSource {
  /** Daily rates from `from` (YYYY-MM-DD) on, oldest first. Throws when they can't be fetched. */
  rates(currency: string, from: string): Promise<FxRate[]>;
}

/** The European Central Bank's reference rates: free, no key, published each working day. */
export class EcbRates implements RateSource {
  constructor(private readonly opts: { fetch?: typeof fetch; timeoutMs?: number } = {}) {}

  async rates(currency: string, from: string): Promise<FxRate[]> {
    const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${encodeURIComponent(currency)}.EUR.SP00.A?startPeriod=${from}&format=csvdata&detail=dataonly`;
    const res = await (this.opts.fetch ?? globalThis.fetch)(url, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000) });
    if (!res.ok) throw new Error(`ECB: HTTP ${res.status}`);
    // Empty when nothing has been published since `from`.
    const [header = '', ...lines] = (await res.text()).trim().split(/\r?\n/);
    const cols = header.split(',');
    const date = cols.indexOf('TIME_PERIOD');
    const value = cols.indexOf('OBS_VALUE');
    if (lines.length && (date < 0 || value < 0)) throw new Error('ECB: unexpected format');
    return lines
      .map((l) => l.split(','))
      .map((c) => ({ date: c[date] ?? '', rate: Number(c[value]) }))
      .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.rate) && r.rate > 0);
  }
}

/** A rate is needed on or before each price: look this far back to step over weekends and holidays. */
const MARGIN_DAYS = 10;

/**
 * Stores the rates that the investments' prices need and aren't there yet. Throws if the source
 * fails; what's stored stays in use.
 */
export async function refreshRates(db: Db, source: RateSource, now = new Date()): Promise<void> {
  const firstPrice = new Map<string, string>();
  const rows = db
    .select({ currency: assetPrices.currency, date: assetPrices.date })
    .from(assetPrices)
    .innerJoin(manualAssets, eq(manualAssets.id, assetPrices.assetId))
    .where(and(isNotNull(manualAssets.isin), eq(manualAssets.archived, false)))
    .orderBy(asc(assetPrices.date))
    .all();
  for (const r of rows) {
    const c = majorCurrency(r.currency).currency;
    if (c !== 'EUR' && isConvertible(c) && !firstPrice.has(c)) firstPrice.set(c, r.date);
  }
  for (const [currency, date] of firstPrice) await ensureRates(db, source, currency, date, now);
}

/** Makes sure there are rates for a currency from `date` up to now. */
export async function ensureRates(db: Db, source: RateSource, currency: string, date: string, now = new Date()): Promise<void> {
  const c = majorCurrency(currency).currency;
  if (c === 'EUR') return;
  const stored = db.select({ date: fxRates.date }).from(fxRates).where(eq(fxRates.currency, c)).orderBy(asc(fxRates.date)).all();
  const first = stored[0]?.date;
  const last = stored.at(-1)?.date;
  const backfill = !first || first > date;
  if (!backfill && last! >= utcDate(now)) return;
  const from = backfill ? utcDate(addDays(new Date(`${date}T00:00:00Z`), -MARGIN_DAYS)) : last!;
  const rates = await source.rates(c, from);
  db.transaction((tx) => {
    for (const r of rates) {
      tx.insert(fxRates).values({ currency: c, ...r }).onConflictDoUpdate({ target: [fxRates.currency, fxRates.date], set: { rate: r.rate } }).run();
    }
  });
}

/** What one unit of `currency` was worth in euros on a date (latest rate up to then); null if unknown. */
export function euroValue(db: Db, currency: string, date: string): number | null {
  const { currency: c, divisor } = majorCurrency(currency);
  if (c === 'EUR') return 1 / divisor;
  const r = db.select().from(fxRates).where(and(eq(fxRates.currency, c), lte(fxRates.date, date))).orderBy(desc(fxRates.date)).limit(1).get();
  return r ? 1 / r.rate / divisor : null;
}

/** Every stored rate of a currency, oldest first. */
export function storedRates(db: Db, currency: string): FxRate[] {
  return db.select({ date: fxRates.date, rate: fxRates.rate }).from(fxRates).where(eq(fxRates.currency, currency)).orderBy(asc(fxRates.date)).all();
}
