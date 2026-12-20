import { isConvertible, majorCurrency } from './currencies.ts';
import { PriceError, type DailyPrice, type Listing, type PriceSource } from './source.ts';
import { isCalendarDate } from '../util/dates.ts';

export interface EodhdOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface SearchRow {
  Code?: string;
  Exchange?: string;
  Name?: string;
  Currency?: string;
  ISIN?: string | null;
  previousClose?: number | null;
  previousCloseDate?: string | null;
}

/** Among listings in equally good currencies: the fund's own NAV first, then the larger exchanges. */
const EXCHANGES = ['EUFUND', 'XETRA', 'AS', 'PA', 'MC', 'MI', 'BR', 'LS', 'IR', 'VI', 'HE', 'F', 'US', 'LSE', 'SW'];
/** Euros need no conversion; whole units read better than pence. */
const currencyRank = (r: SearchRow) => (r.Currency === 'EUR' ? 0 : majorCurrency(r.Currency!).divisor === 1 ? 1 : 2);
const rank = (r: SearchRow) => {
  const i = EXCHANGES.indexOf(r.Exchange ?? '');
  return i < 0 ? EXCHANGES.length : i;
};

/**
 * EODHD (eodhd.com), with the user's own key. The free plan has 20 requests a day and one year of
 * prices; search and daily prices cost one request each, checking the key none.
 *
 * The key travels in the URL (the only way EODHD documents), so URLs must never reach an error
 * message or a log.
 */
export class EodhdClient implements PriceSource {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: EodhdOptions) {
    this.baseUrl = opts.baseUrl ?? 'https://eodhd.com/api';
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
  }

  async checkKey(): Promise<void> {
    await this.get('user');
  }

  async find(isin: string): Promise<Listing> {
    const rows = (await this.get(`search/${encodeURIComponent(isin)}`)) as SearchRow[];
    if (!Array.isArray(rows)) throw new PriceError('other', 'search');
    const listings = rows.filter((r) => r.ISIN === isin && r.Code && r.Exchange);
    if (!listings.length) throw new PriceError('notFound');
    const best = listings.filter((r) => r.Currency && isConvertible(r.Currency)).sort((a, b) => currencyRank(a) - currencyRank(b) || rank(a) - rank(b))[0];
    if (!best) throw new PriceError('noCurrency');
    const priced = validPrice(best.previousClose) && isCalendarDate(best.previousCloseDate);
    return {
      isin,
      symbol: `${best.Code}.${best.Exchange}`,
      name: best.Name?.trim() || isin,
      currency: best.Currency!,
      price: priced ? best.previousClose! : null,
      date: priced ? best.previousCloseDate! : null,
    };
  }

  async dailyPrices(symbol: string, from: string): Promise<DailyPrice[]> {
    const rows = (await this.get(`eod/${encodeURIComponent(symbol)}`, { from, period: 'd', order: 'a' })) as { date?: string; close?: number }[];
    if (!Array.isArray(rows)) throw new PriceError('other', 'eod');
    // `close`, not `adjusted_close`: units × the price people actually paid that day.
    return rows.filter((r) => isCalendarDate(r.date) && validPrice(r.close)).map((r) => ({ date: r.date!, price: r.close! }));
  }

  private async get(path: string, query: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/${path}`);
    for (const [k, v] of Object.entries({ ...query, fmt: 'json', api_token: this.opts.apiKey })) url.searchParams.set(k, v);
    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000) });
      text = await res.text();
    } catch {
      throw new PriceError('offline');
    }
    if (res.status === 401 || res.status === 403) throw new PriceError('badKey');
    if (res.status === 402 || res.status === 429) throw new PriceError('quota');
    if (res.status === 404) throw new PriceError('notFound');
    if (res.status >= 500) throw new PriceError('offline');
    if (!res.ok) throw new PriceError('other', `HTTP ${res.status}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new PriceError('other', 'JSON');
    }
  }
}

const validPrice = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
