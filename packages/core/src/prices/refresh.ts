import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { savePrices } from '../assets.ts';
import type { Db } from '../db/client.ts';
import { assetPrices, manualAssets } from '../db/schema.ts';
import { addDays, localDate } from '../util/dates.ts';
import { PriceError, type PriceSource } from './source.ts';

/** Prices change once a day: asking more often would only use up the user's daily requests. */
export const PRICE_REFRESH_HOURS = 20;
const HISTORY_DAYS = 365;

export interface RefreshOptions {
  now?: Date;
  /** Ask even if the price was checked recently. */
  force?: boolean;
  assetId?: number;
}

/**
 * Brings the prices of the investments up to date: one request each, plus one the first time to
 * find the listing. Problems are stored on the asset (priceError) instead of thrown, and the last
 * price stays in use. Least recently checked first, so if the daily requests run out the rest get
 * their turn next time.
 */
export async function refreshPrices(db: Db, source: PriceSource, opts: RefreshOptions = {}): Promise<{ updated: number; failed: number }> {
  const now = opts.now ?? new Date();
  const due = new Date(now.getTime() - PRICE_REFRESH_HOURS * 3_600_000).toISOString();
  const assets = db
    .select()
    .from(manualAssets)
    .where(and(isNotNull(manualAssets.isin), eq(manualAssets.archived, false), opts.assetId == null ? undefined : eq(manualAssets.id, opts.assetId)))
    .all()
    .filter((a) => opts.force || !a.priceCheckedAt || a.priceCheckedAt < due)
    .sort((a, b) => (a.priceCheckedAt ?? '').localeCompare(b.priceCheckedAt ?? ''));

  let updated = 0;
  let failed = 0;
  for (const a of assets) {
    const patch = (p: Partial<typeof manualAssets.$inferInsert>) => db.update(manualAssets).set(p).where(eq(manualAssets.id, a.id)).run();
    try {
      let symbol = a.priceSymbol;
      let currency = a.currency;
      if (!symbol) {
        ({ symbol, currency } = await source.find(a.isin!));
        patch({ priceSymbol: symbol, currency });
      }
      const last = db
        .select({ date: assetPrices.date })
        .from(assetPrices)
        .where(and(eq(assetPrices.assetId, a.id), eq(assetPrices.manual, false)))
        .orderBy(desc(assetPrices.date))
        .limit(1)
        .get();
      // From the last known day itself, in case that price was corrected.
      const prices = await source.dailyPrices(symbol, last?.date ?? localDate(addDays(now, -HISTORY_DAYS)));
      savePrices(db, a.id, prices, currency);
      patch({ priceCheckedAt: now.toISOString(), priceError: null });
      updated++;
    } catch (e) {
      if (!(e instanceof PriceError)) throw e;
      failed++;
      // Not answered: the next sync tries again. Answered with a "no": wait like after a success.
      patch(e.reason === 'offline' ? { priceError: e.message } : { priceError: e.message, priceCheckedAt: now.toISOString() });
      // These would fail the same way for every asset.
      if (e.reason === 'offline' || e.reason === 'badKey' || e.reason === 'quota') break;
    }
  }
  return { updated, failed };
}
