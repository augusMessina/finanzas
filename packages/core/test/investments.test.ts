import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { addTrade, assetValues, createAsset, createInvestment, deleteTrade, investmentHistory, listAssets, listTrades, savePrices, setAssetValue, setManualPrice, UNIT, updateAsset } from '../src/assets.ts';
import { fxRates, manualAssets } from '../src/db/schema.ts';
import { EodhdClient } from '../src/prices/eodhd.ts';
import { EcbRates, refreshRates, type RateSource } from '../src/prices/fx.ts';
import { parseIsin } from '../src/prices/isin.ts';
import { refreshPrices } from '../src/prices/refresh.ts';
import { PriceError, type PriceSource } from '../src/prices/source.ts';
import { financeReportMarkdown } from '../src/queries/ai-export.ts';
import { currentNetWorth, netWorthSeries } from '../src/queries/aggregates.ts';
import { memoryDb } from './helpers.ts';

const ISIN = 'IE00B03HD191';
const buy = (over = {}) => ({ name: 'World fund', isin: ISIN, date: '2026-10-10', unitsMicro: 10 * UNIT, ...over });

describe('parseIsin', () => {
  it('accepts real ISINs however they are typed', () => {
    for (const i of ['IE00B03HD191', 'ES0165242001', 'LU0996182563', 'IE00BK5BQT80', 'US0378331005']) expect(parseIsin(i)).toBe(i);
    expect(parseIsin(' ie00 b03h d191 ')).toBe(ISIN);
  });
  it('rejects typos', () => {
    for (const i of ['IE00B03HD192', 'IE00B03HD19', 'IE00B03HD291', '', 'hello']) expect(parseIsin(i)).toBeNull();
  });
});

describe('investments', () => {
  it('are worth the units held × the latest price, from the first price on', () => {
    const db = memoryDb();
    const a = createInvestment(db, buy());
    expect(listAssets(db)[0]).toMatchObject({ isin: ISIN, unitsMicro: 10 * UNIT, latestPrice: null, latestValueCents: null });
    savePrices(db, a.id, [{ date: '2026-10-08', price: 50 }, { date: '2026-10-30', price: 55.5 }, { date: '2026-11-27', price: 60.1234 }]);
    addTrade(db, a.id, '2026-11-15', 2_500_000);
    addTrade(db, a.id, '2026-12-01', -5 * UNIT);
    expect(assetValues(db, a)).toEqual([
      { date: '2026-10-10', amountCents: 50_000 },
      { date: '2026-10-30', amountCents: 55_500 },
      { date: '2026-11-15', amountCents: 69_375 },
      { date: '2026-11-27', amountCents: 75_154 },
      { date: '2026-12-01', amountCents: 45_093 },
    ]);
    expect(netWorthSeries(db, '2026-09', '2026-12', '2026-12-15').map((p) => p.assets[a.id])).toEqual([undefined, 55_500, 75_154, 45_093]);
    expect(listAssets(db)[0]).toMatchObject({ latestValueCents: 45_093, latestValueDate: '2026-11-27', unitsMicro: 7_500_000, latestPrice: 60.1234 });
  });

  it('history: prices in euros, following the exchange rate, and the trades; only investments in use', () => {
    const db = memoryDb();
    const a = createInvestment(db, buy({ currency: 'USD' }));
    savePrices(db, a.id, [{ date: '2026-10-01', price: 11 }, { date: '2026-10-12', price: 22 }], 'USD');
    expect(investmentHistory(db)[0]!.prices).toEqual([]); // no exchange rate yet
    db.insert(fxRates).values([{ currency: 'USD', date: '2026-10-05', rate: 1.1 }, { currency: 'USD', date: '2026-10-13', rate: 1 }]).run();
    addTrade(db, a.id, '2026-10-14', -UNIT);
    createAsset(db, { name: 'Plan' });
    updateAsset(db, createInvestment(db, buy()).id, { archived: true });
    const [h, ...rest] = investmentHistory(db);
    expect(rest).toEqual([]);
    expect(h!.prices.map((p) => [p.date, Math.round(p.eur * 100) / 100])).toEqual([['2026-10-05', 10], ['2026-10-12', 20], ['2026-10-13', 22]]);
    expect(h!.trades.map((t) => [t.date, t.unitsMicro])).toEqual([['2026-10-10', 10 * UNIT], ['2026-10-14', -UNIT]]);
    // The graphs and the net worth agree.
    expect(assetValues(db, a).at(-1)).toEqual({ date: '2026-10-14', amountCents: 19_800 });
  });

  it('add to manual assets in the net worth, unless excluded or archived', () => {
    const db = memoryDb();
    const a = createInvestment(db, buy({ price: { date: '2026-10-09', price: 50 } }));
    setAssetValue(db, createAsset(db, { name: 'Plan' }).id, '2026-10-01', 1_000);
    expect(currentNetWorth(db)).toEqual({ total: 51_000, accounts: 0, assets: 51_000 });
    updateAsset(db, a.id, { includeInTotals: false });
    expect(currentNetWorth(db).assets).toBe(1_000);
  });

  it('never hold fewer than zero units, on any date', () => {
    const db = memoryDb();
    const a = createInvestment(db, buy());
    expect(() => addTrade(db, a.id, '2026-10-01', -UNIT)).toThrow(/negativeUnits/);
    expect(() => addTrade(db, a.id, '2026-10-11', -11 * UNIT)).toThrow(/negativeUnits/);
    addTrade(db, a.id, '2026-10-11', -10 * UNIT);
    expect(() => deleteTrade(db, listTrades(db, a.id)[0]!.id)).toThrow(/negativeUnits/);
    expect(listTrades(db, a.id)).toHaveLength(2);
  });

  it('rejects a bad ISIN, no units or no name without leaving anything behind', () => {
    const db = memoryDb();
    expect(() => createInvestment(db, buy({ isin: 'IE00B03HD192' }))).toThrow(/badIsin/);
    expect(() => createInvestment(db, buy({ unitsMicro: 0 }))).toThrow(/badUnits/);
    expect(() => createInvestment(db, buy({ name: ' ' }))).toThrow(/emptyName/);
    expect(listAssets(db)).toEqual([]);
  });

  it('keeps prices typed by hand', () => {
    const db = memoryDb();
    const a = createInvestment(db, buy());
    setManualPrice(db, a.id, '2026-10-12', 40);
    savePrices(db, a.id, [{ date: '2026-10-12', price: 99 }]);
    expect(listAssets(db)[0]!.latestPrice).toBe(40);
  });

  it('appear in the AI report with their units', () => {
    const db = memoryDb({ seed: true });
    createInvestment(db, buy({ unitsMicro: 2_500_000, price: { date: '2026-10-09', price: 50 } }));
    expect(financeReportMarkdown(db, 'en', new Date('2026-12-01')).markdown).toContain('World fund (IE00B03HD191, 2.5 units)');
  });
});

function fakeSource(over: Partial<PriceSource> = {}) {
  return {
    checkKey: vi.fn(async () => {}),
    find: vi.fn(async (isin: string) => ({ isin, symbol: `${isin}.EUFUND`, name: 'X', currency: 'EUR', price: 1, date: '2026-12-14' })),
    dailyPrices: vi.fn(async () => [{ date: '2026-12-14', price: 60 }]),
    ...over,
  };
}

describe('refreshPrices', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const row = (db: ReturnType<typeof memoryDb>, id: number) => db.select().from(manualAssets).where(eq(manualAssets.id, id)).get()!;

  it('finds the listing once, fetches a year, then only what is new, at most once a day', async () => {
    const db = memoryDb();
    const a = createInvestment(db, buy());
    createAsset(db, { name: 'Plan' });
    const s = fakeSource();
    expect(await refreshPrices(db, s, { now })).toEqual({ updated: 1, failed: 0 });
    expect(s.dailyPrices).toHaveBeenLastCalledWith(`${ISIN}.EUFUND`, '2025-12-15');
    expect(listAssets(db)[0]!.latestValueCents).toBe(60_000);
    await refreshPrices(db, s, { now: new Date('2026-12-15T18:00:00Z') });
    expect(s.dailyPrices).toHaveBeenCalledTimes(1);
    await refreshPrices(db, s, { now: new Date('2026-12-16T12:00:00Z') });
    expect(s.dailyPrices).toHaveBeenLastCalledWith(`${ISIN}.EUFUND`, '2026-12-14');
    expect(s.find).toHaveBeenCalledTimes(1);
    await refreshPrices(db, s, { now: new Date('2026-12-16T12:01:00Z'), force: true, assetId: a.id });
    expect(s.dailyPrices).toHaveBeenCalledTimes(3);
  });

  it('keeps the last price and stores the problem; one unknown fund does not stop the rest', async () => {
    const db = memoryDb();
    const a = createInvestment(db, buy({ price: { date: '2026-10-09', price: 50 } }));
    const b = createInvestment(db, buy({ isin: 'ES0165242001' }));
    const s = fakeSource({ find: vi.fn(async (isin: string) => { if (isin === ISIN) throw new PriceError('notFound'); return { isin, symbol: 'S', name: 'X', currency: 'EUR', price: null, date: null }; }) });
    expect(await refreshPrices(db, s, { now })).toEqual({ updated: 1, failed: 1 });
    expect(row(db, a.id).priceError).toContain('errors.prices.notFound');
    expect(listAssets(db)[0]!.latestPrice).toBe(50);
    expect(row(db, b.id).priceError).toBeNull();
  });

  it('stops when the daily requests run out; after being offline it tries again at the next sync', async () => {
    const db = memoryDb();
    createInvestment(db, buy({ symbol: 'A' }));
    createInvestment(db, buy({ symbol: 'B', isin: 'ES0165242001' }));
    const quota = fakeSource({ dailyPrices: vi.fn(async () => { throw new PriceError('quota'); }) });
    await refreshPrices(db, quota, { now });
    expect(quota.dailyPrices).toHaveBeenCalledTimes(1);

    const offline = fakeSource({ dailyPrices: vi.fn(async () => { throw new PriceError('offline'); }) });
    await refreshPrices(db, offline, { now });
    expect(offline.dailyPrices).toHaveBeenCalledWith('B', expect.any(String));
    expect(row(db, 2)).toMatchObject({ priceCheckedAt: null });
    const ok = fakeSource();
    await refreshPrices(db, ok, { now });
    expect(row(db, 2).priceError).toBeNull();
  });
});

describe('EodhdClient', () => {
  const client = (status: number, body: unknown) => {
    const fetch = vi.fn(async (_url: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
    return { fetch, c: new EodhdClient({ apiKey: 'SECRET', fetch: fetch as unknown as typeof globalThis.fetch }) };
  };
  const listing = (Code: string, Exchange: string, Currency: string, ISIN = 'IE00B4L5Y983') => ({ Code, Exchange, Currency, ISIN, Name: 'ETF', previousClose: 124.33, previousCloseDate: '2026-12-15' });

  it('picks a euro listing of that exact ISIN, preferring the larger exchanges', async () => {
    const { c } = client(200, [listing('IWDA', 'LSE', 'USD'), listing('EUNL', 'F', 'EUR'), listing('X', 'XETRA', 'EUR', 'OTHER'), listing('IWDA', 'AS', 'EUR'), listing('EUNL', 'XETRA', 'EUR')]);
    expect(await c.find('IE00B4L5Y983')).toEqual({ isin: 'IE00B4L5Y983', symbol: 'EUNL.XETRA', name: 'ETF', currency: 'EUR', price: 124.33, date: '2026-12-15' });
  });

  it('explains why there is no listing', async () => {
    await expect(client(200, []).c.find(ISIN)).rejects.toMatchObject({ reason: 'notFound' });
    await expect(client(200, [listing('X', 'TW', 'TWD')]).c.find('IE00B4L5Y983')).rejects.toMatchObject({ reason: 'noCurrency' });
  });

  it('without a euro listing, takes another currency, whole units before pence', async () => {
    const { c } = client(200, [listing('SWDA', 'LSE', 'GBX'), listing('SWDA', 'SW', 'USD'), listing('IWDA', 'LSE', 'USD')]);
    expect(await c.find('IE00B4L5Y983')).toMatchObject({ symbol: 'IWDA.LSE', currency: 'USD' });
    expect(await client(200, [listing('SWDA', 'LSE', 'GBX')]).c.find('IE00B4L5Y983')).toMatchObject({ symbol: 'SWDA.LSE', currency: 'GBX' });
  });

  it('uses the unadjusted close and skips unusable rows', async () => {
    const { c, fetch } = client(200, [{ date: '2026-12-14', close: 62.33, adjusted_close: 60 }, { date: '2026-12-15', close: 0 }, { warning: 'free plan' }]);
    expect(await c.dailyPrices('A.EUFUND', '2026-12-01')).toEqual([{ date: '2026-12-14', price: 62.33 }]);
    expect(String(fetch.mock.calls[0]![0])).toContain('from=2026-12-01');
  });

  it.each([[401, 'badKey'], [402, 'quota'], [429, 'quota'], [404, 'notFound'], [503, 'offline'], [400, 'other']])('HTTP %i → %s, without the key in the message', async (status, reason) => {
    const e = await client(status, 'no').c.checkKey().catch((x: unknown) => x);
    expect(e).toMatchObject({ reason });
    expect(String((e as Error).message)).not.toContain('SECRET');
  });
});

describe('other currencies', () => {
  const rate = (db: ReturnType<typeof memoryDb>, currency: string, date: string, r: number) => db.insert(fxRates).values({ currency, date, rate: r }).run();

  it("are converted at each day's rate", () => {
    const db = memoryDb();
    const a = createInvestment(db, buy({ currency: 'USD' }));
    savePrices(db, a.id, [{ date: '2026-10-10', price: 110 }], 'USD');
    expect(listAssets(db)[0]).toMatchObject({ latestPrice: 110, latestPriceCurrency: 'USD', latestPriceEur: null, latestValueCents: null });
    expect(currentNetWorth(db).assets).toBe(0);
    rate(db, 'USD', '2026-10-09', 1.1);
    rate(db, 'USD', '2026-11-30', 1.25);
    expect(netWorthSeries(db, '2026-10', '2026-11', '2026-12-15').map((p) => p.assets[a.id])).toEqual([100_000, 88_000]);
    expect(listAssets(db)[0]).toMatchObject({ latestPriceEur: 88, latestValueCents: 88_000, latestValueDate: '2026-10-10' });
  });

  it('read pence as hundredths of a pound', () => {
    const db = memoryDb();
    createInvestment(db, buy({ currency: 'GBX', price: { date: '2026-12-15', price: 10_416 } }));
    rate(db, 'GBP', '2026-12-15', 0.8);
    expect(listAssets(db)[0]!.latestPriceEur).toBeCloseTo(130.2);
    expect(listAssets(db)[0]!.latestValueCents).toBe(130_200);
  });

  it('can be mixed: a price typed in euros on a fund quoted in dollars', async () => {
    const db = memoryDb();
    const a = createInvestment(db, buy({ price: { date: '2026-10-12', price: 50 } }));
    rate(db, 'USD', '2026-10-09', 2);
    const s = fakeSource({ find: vi.fn(async (isin: string) => ({ isin, symbol: 'S.LSE', name: 'X', currency: 'USD', price: null, date: null })), dailyPrices: vi.fn(async () => [{ date: '2026-10-20', price: 120 }]) });
    await refreshPrices(db, s);
    expect(assetValues(db, a)).toEqual([{ date: '2026-10-12', amountCents: 50_000 }, { date: '2026-10-20', amountCents: 60_000 }]);
    expect(listAssets(db)[0]).toMatchObject({ currency: 'USD', latestPriceCurrency: 'USD' });
  });

  it('are refused without a rate to convert them', () => {
    expect(() => createInvestment(memoryDb(), buy({ currency: 'TWD' }))).toThrow(/noCurrency/);
  });

  it('only the rates that are missing are fetched', async () => {
    const db = memoryDb();
    const rates = vi.fn(async (_c: string, from: string) => [{ date: from, rate: 1.1 }, { date: '2026-12-14', rate: 1.2 }]);
    const source: RateSource = { rates };
    createInvestment(db, buy({ price: { date: '2026-10-10', price: 1 } }));
    await refreshRates(db, source, new Date('2026-12-14T18:00:00Z'));
    expect(rates).not.toHaveBeenCalled();
    const a = createInvestment(db, buy({ currency: 'USD', price: { date: '2026-10-10', price: 1 } }));
    await refreshRates(db, source, new Date('2026-12-14T18:00:00Z'));
    expect(rates).toHaveBeenLastCalledWith('USD', '2026-09-30');
    await refreshRates(db, source, new Date('2026-12-14T20:00:00Z'));
    expect(rates).toHaveBeenCalledTimes(1);
    await refreshRates(db, source, new Date('2026-12-15T18:00:00Z'));
    expect(rates).toHaveBeenLastCalledWith('USD', '2026-12-14');
    setManualPrice(db, a.id, '2026-01-10', 1, 'USD');
    await refreshRates(db, source, new Date('2026-12-15T18:00:00Z'));
    expect(rates).toHaveBeenLastCalledWith('USD', '2025-12-31');
  });

  it('reads the ECB format, including an empty answer', async () => {
    const ecb = (body: string, status = 200) => new EcbRates({ fetch: (async () => new Response(body, { status })) as unknown as typeof fetch });
    const csv = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\r\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-14,1.0754\r\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-15,\r\n';
    expect(await ecb(csv).rates('USD', '2026-12-14')).toEqual([{ date: '2026-12-14', rate: 1.0754 }]);
    expect(await ecb('').rates('USD', '2026-12-16')).toEqual([]);
    await expect(ecb('no', 503).rates('USD', '2026-12-16')).rejects.toThrow(/503/);
  });
});
