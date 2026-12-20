import { CodedError } from '../util/coded.ts';

/** One place a fund or share is quoted. */
export interface Listing {
  isin: string;
  /** The source's own id, passed back to dailyPrices(). */
  symbol: string;
  name: string;
  currency: string;
  /** Latest price, when the source gives it with the search. */
  price: number | null;
  date: string | null;
}

export interface DailyPrice {
  date: string;
  price: number;
}

/** Where prices come from. Only ISINs and symbols are ever sent: never units or amounts. */
export interface PriceSource {
  /** Where to take an ISIN's price from: in euros if possible. Throws a PriceError if there's nowhere. */
  find(isin: string): Promise<Listing>;
  /** Prices from `from` (YYYY-MM-DD) on, oldest first. */
  dailyPrices(symbol: string, from: string): Promise<DailyPrice[]>;
  /** Throws a PriceError if the key doesn't work. */
  checkKey(): Promise<void>;
}

export type PriceErrorReason = 'badKey' | 'quota' | 'offline' | 'notFound' | 'noCurrency' | 'other';

export class PriceError extends CodedError {
  constructor(
    readonly reason: PriceErrorReason,
    detail?: string,
  ) {
    super(`errors.prices.${reason}`, detail == null ? undefined : { detail });
    this.name = 'PriceError';
  }
}
