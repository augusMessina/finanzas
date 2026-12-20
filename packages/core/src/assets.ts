import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from './db/client.ts';
import { assetPrices, assetTrades, assetValuations, manualAssets, type AssetTrade, type ManualAsset } from './db/schema.ts';
import { parseIsin } from './prices/isin.ts';
import { isConvertible, majorCurrency } from './prices/currencies.ts';
import { euroValue, storedRates } from './prices/fx.ts';
import type { DailyPrice } from './prices/source.ts';
import { CodedError } from './util/coded.ts';

/**
 * Assets no bank reports. Either valued by hand (a pension plan, a flat), or an investment with an
 * ISIN, worth units held × price, converted to euros. Both come down to a list of dated values: see assetValues().
 */

/** Units are stored as integers, in millionths (funds use up to six decimals). */
export const UNIT = 1_000_000;

export interface AssetWithValue extends ManualAsset {
  latestValueCents: number | null;
  /** When that value is from; for an investment, the date of its price. */
  latestValueDate: string | null;
  /** Investments only. */
  unitsMicro: number | null;
  latestPrice: number | null;
  latestPriceCurrency: string | null;
  /** The latest price in euros, at today's rate; null while there's no exchange rate. */
  latestPriceEur: number | null;
}

export interface NewInvestment {
  name: string;
  isin: string;
  /** From a lookup; without it, the first price refresh finds the listing. */
  symbol?: string | null;
  /** The currency it's quoted in. Default EUR. */
  currency?: string;
  date: string;
  unitsMicro: number;
  /** Typed in by hand. */
  price?: DailyPrice | null;
}

export function createAsset(db: Db, a: { name: string; currency?: string; includeInTotals?: boolean }): ManualAsset {
  const name = a.name.trim();
  if (!name) throw new CodedError('errors.emptyName');
  return db.insert(manualAssets).values({ name, currency: a.currency ?? 'EUR', includeInTotals: a.includeInTotals ?? true }).returning().get();
}

export function updateAsset(db: Db, id: number, patch: Partial<Pick<ManualAsset, 'name' | 'includeInTotals' | 'archived'>>): ManualAsset {
  return db.update(manualAssets).set(patch).where(eq(manualAssets.id, id)).returning().get();
}

export function deleteAsset(db: Db, id: number): void {
  db.delete(manualAssets).where(eq(manualAssets.id, id)).run();
}

export function createInvestment(db: Db, n: NewInvestment): ManualAsset {
  const name = n.name.trim();
  if (!name) throw new CodedError('errors.emptyName');
  const isin = parseIsin(n.isin);
  if (!isin) throw new CodedError('errors.badIsin');
  const currency = n.currency ?? 'EUR';
  checkCurrency(currency);
  return db.transaction((tx) => {
    const a = tx.insert(manualAssets).values({ name, isin, currency, priceSymbol: n.symbol ?? null }).returning().get();
    addTrade(tx as unknown as Db, a.id, n.date, n.unitsMicro);
    if (n.price) setManualPrice(tx as unknown as Db, a.id, n.price.date, n.price.price, currency);
    return a;
  });
}

export function listTrades(db: Db, assetId: number): AssetTrade[] {
  return db.select().from(assetTrades).where(eq(assetTrades.assetId, assetId)).orderBy(asc(assetTrades.date), asc(assetTrades.id)).all();
}

/** Records a purchase (positive units) or a sale (negative). */
export function addTrade(db: Db, assetId: number, date: string, unitsMicro: number): void {
  checkDate(date);
  if (!Number.isSafeInteger(unitsMicro) || unitsMicro === 0) throw new CodedError('errors.badUnits');
  db.transaction((tx) => {
    tx.insert(assetTrades).values({ assetId, date, unitsMicro }).run();
    checkHoldings(tx as unknown as Db, assetId);
  });
}

export function deleteTrade(db: Db, tradeId: number): void {
  db.transaction((tx) => {
    const t = tx.delete(assetTrades).where(eq(assetTrades.id, tradeId)).returning().get();
    if (t) checkHoldings(tx as unknown as Db, t.assetId);
  });
}

/** Nobody can hold fewer than zero units, on any date. */
function checkHoldings(db: Db, assetId: number): void {
  let units = 0;
  // Same-day purchases count before sales.
  for (const t of listTrades(db, assetId).sort((a, b) => a.date.localeCompare(b.date) || b.unitsMicro - a.unitsMicro)) {
    units += t.unitsMicro;
    if (units < 0) throw new CodedError('errors.negativeUnits');
  }
}

/** A price typed in by the user, for funds the price source doesn't have (or without one). */
export function setManualPrice(db: Db, assetId: number, date: string, price: number, currency = 'EUR'): void {
  checkDate(date);
  checkCurrency(currency);
  if (!Number.isFinite(price) || price <= 0) throw new CodedError('errors.badAmount');
  db.insert(assetPrices)
    .values({ assetId, date, price, currency, manual: true })
    .onConflictDoUpdate({ target: [assetPrices.assetId, assetPrices.date], set: { price, currency, manual: true } })
    .run();
}

/** Prices from the price source; the ones typed in by hand stay. */
export function savePrices(db: Db, assetId: number, prices: DailyPrice[], currency = 'EUR'): void {
  db.transaction((tx) => {
    for (const { date, price } of prices) {
      tx.insert(assetPrices)
        .values({ assetId, date, price, currency })
        .onConflictDoUpdate({ target: [assetPrices.assetId, assetPrices.date], set: { price, currency }, setWhere: eq(assetPrices.manual, false) })
        .run();
    }
  });
}

function checkCurrency(currency: string): void {
  if (!isConvertible(currency)) throw new CodedError('errors.prices.noCurrency');
}

function checkDate(date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new CodedError('errors.badDate');
}

/** Records the asset's value on a date (replaces an existing value for that date). */
export function setAssetValue(db: Db, assetId: number, date: string, amountCents: number): void {
  checkDate(date);
  if (!Number.isSafeInteger(amountCents)) throw new CodedError('errors.badAmount');
  db.insert(assetValuations)
    .values({ assetId, date, amountCents })
    .onConflictDoUpdate({ target: [assetValuations.assetId, assetValuations.date], set: { amountCents } })
    .run();
}

export function deleteAssetValue(db: Db, assetId: number, date: string): void {
  db.delete(assetValuations).where(and(eq(assetValuations.assetId, assetId), eq(assetValuations.date, date))).run();
}

/**
 * Every date the asset's value changed, oldest first, in euro cents; each value holds until the
 * next one. An investment changes with its units, its price and the exchange rate, and has no value
 * before its first known price (the source's history is limited).
 */
export function assetValues(db: Db, asset: Pick<ManualAsset, 'id' | 'isin'>): { date: string; amountCents: number }[] {
  if (asset.isin == null) return assetHistory(db, asset.id).map(({ date, amountCents }) => ({ date, amountCents }));
  const trades = listTrades(db, asset.id);
  const prices = euroPrices(db, asset.id);
  const out: { date: string; amountCents: number }[] = [];
  let units = 0;
  let eur: number | null = null;
  let t = 0;
  let p = 0;
  for (const date of [...new Set([...trades, ...prices].map((x) => x.date))].sort()) {
    while (t < trades.length && trades[t]!.date <= date) units += trades[t++]!.unitsMicro;
    while (p < prices.length && prices[p]!.date <= date) eur = prices[p++]!.eur;
    if (t > 0 && eur != null) out.push({ date, amountCents: Math.round((units / UNIT) * eur * 100) });
  }
  return out;
}

/**
 * The price of one unit in euros, on every day the price or its exchange rate changed, oldest
 * first. Starts once both are known.
 */
function euroPrices(db: Db, assetId: number): { date: string; eur: number }[] {
  const prices = pricesOf(db, assetId);
  const currencies = new Set(prices.map((x) => majorCurrency(x.currency).currency));
  currencies.delete('EUR');
  const rates = [...currencies].flatMap((currency) => storedRates(db, currency).map((r) => ({ ...r, currency }))).sort((a, b) => a.date.localeCompare(b.date));
  const rate = new Map<string, number>([['EUR', 1]]);
  const out: { date: string; eur: number }[] = [];
  let price: QuotedPrice | null = null;
  let p = 0;
  let r = 0;
  for (const date of [...new Set([...prices, ...rates].map((x) => x.date))].sort()) {
    while (p < prices.length && prices[p]!.date <= date) price = prices[p++]!;
    for (; r < rates.length && rates[r]!.date <= date; r++) rate.set(rates[r]!.currency, rates[r]!.rate);
    if (!price) continue;
    const { currency, divisor } = majorCurrency(price.currency);
    const perEuro = rate.get(currency);
    if (perEuro) out.push({ date, eur: price.price / divisor / perEuro });
  }
  return out;
}

/** What the graphs are drawn from. */
export interface InvestmentHistory {
  assetId: number;
  /** The price of one unit in euros; each holds until the next one. Oldest first. */
  prices: { date: string; eur: number }[];
  /** Purchases (positive) and sales (negative), oldest first. */
  trades: { id: number; date: string; unitsMicro: number }[];
}

/** Prices and purchases of every investment in use. */
export function investmentHistory(db: Db): InvestmentHistory[] {
  return db
    .select({ id: manualAssets.id })
    .from(manualAssets)
    .where(and(isNotNull(manualAssets.isin), eq(manualAssets.archived, false)))
    .all()
    .map(({ id }) => ({
      assetId: id,
      prices: euroPrices(db, id),
      trades: listTrades(db, id).map((t) => ({ id: t.id, date: t.date, unitsMicro: t.unitsMicro })),
    }));
}

type QuotedPrice = DailyPrice & { currency: string };

function pricesOf(db: Db, assetId: number): QuotedPrice[] {
  return db
    .select({ date: assetPrices.date, price: assetPrices.price, currency: assetPrices.currency })
    .from(assetPrices)
    .where(eq(assetPrices.assetId, assetId))
    .orderBy(asc(assetPrices.date))
    .all();
}

export function listAssets(db: Db): AssetWithValue[] {
  return db
    .select()
    .from(manualAssets)
    .all()
    .map((a) => {
      const value = assetValues(db, a).at(-1);
      if (a.isin == null) return { ...a, latestValueCents: value?.amountCents ?? null, latestValueDate: value?.date ?? null, unitsMicro: null, latestPrice: null, latestPriceCurrency: null, latestPriceEur: null };
      const price = pricesOf(db, a.id).at(-1);
      const unitsMicro = listTrades(db, a.id).reduce((s, t) => s + t.unitsMicro, 0);
      // '9999': the latest rate there is.
      const euros = price && euroValue(db, price.currency, '9999');
      return {
        ...a,
        latestValueCents: value?.amountCents ?? null,
        latestValueDate: price?.date ?? null,
        unitsMicro,
        latestPrice: price?.price ?? null,
        latestPriceCurrency: price?.currency ?? null,
        latestPriceEur: price && euros ? price.price * euros : null,
      };
    });
}

export function assetHistory(db: Db, assetId: number) {
  return db.select().from(assetValuations).where(eq(assetValuations.assetId, assetId)).orderBy(sql`${assetValuations.date}`).all();
}
