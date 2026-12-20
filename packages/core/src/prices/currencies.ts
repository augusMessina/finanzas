// No imports: the desktop renderer uses this file too.

/** The currencies the European Central Bank publishes a daily rate for, most common first. */
export const FX_CURRENCIES = ['USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'JPY', 'CAD', 'AUD', 'HKD', 'SGD', 'NZD', 'CNY', 'INR', 'KRW', 'BRL', 'MXN', 'ZAR', 'TRY', 'ILS', 'ISK', 'IDR', 'MYR', 'PHP', 'THB'] as const;

/** Some exchanges quote in hundredths: London in pence (GBX), Tel Aviv in agorot, Johannesburg in cents. */
const MINOR_UNITS: Record<string, string> = { GBX: 'GBP', ILA: 'ILS', ZAC: 'ZAR' };

/** "GBX" → GBP and 100. */
export function majorCurrency(currency: string): { currency: string; divisor: number } {
  const major = MINOR_UNITS[currency];
  return major ? { currency: major, divisor: 100 } : { currency, divisor: 1 };
}

/** Whether a price in this currency can be turned into euros. */
export function isConvertible(currency: string): boolean {
  const c = majorCurrency(currency).currency;
  return c === 'EUR' || (FX_CURRENCIES as readonly string[]).includes(c);
}
