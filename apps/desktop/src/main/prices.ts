import { EcbRates, ensureRates, EodhdClient, euroValue, localDate, refreshPrices, refreshRates, type Db, type Listing, type PriceSource, type RateSource } from '@finanzas/core';
import type { PriceKeyStore } from './secrets.ts';

export interface PriceServiceDeps {
  db: Db;
  keys: PriceKeyStore;
  makeSource?: (apiKey: string) => PriceSource;
  rates?: RateSource;
  /** Prices or their errors changed outside the renderer's own calls. */
  onChanged?: () => void;
}

/**
 * Investment prices with the user's own key (without one, they're typed in by hand), and the
 * exchange rates for the ones that aren't in euros, which need no key.
 */
export class PriceService {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly makeSource: (apiKey: string) => PriceSource;
  private readonly rates: RateSource;

  constructor(private readonly deps: PriceServiceDeps) {
    this.makeSource = deps.makeSource ?? ((apiKey) => new EodhdClient({ apiKey }));
    this.rates = deps.rates ?? new EcbRates();
  }

  configured(): boolean {
    return this.deps.keys.current() != null;
  }

  /** Null without a key. */
  source(): PriceSource | null {
    const k = this.deps.keys.current();
    return k && this.makeSource(k.apiKey);
  }

  /** What a listing's price is in euros, or null if there's no exchange rate to be had. */
  async inEuros(l: Listing): Promise<number | null> {
    if (l.price == null) return null;
    const today = localDate(new Date());
    await this.tryRates(() => ensureRates(this.deps.db, this.rates, l.currency, today));
    const euros = euroValue(this.deps.db, l.currency, today);
    return euros == null ? null : l.price * euros;
  }

  /** Checks the key before storing it, then fetches every price with it. */
  async setKey(apiKey: string): Promise<void> {
    await this.makeSource(apiKey).checkKey();
    await this.deps.keys.save({ apiKey });
    this.refreshInBackground({ force: true });
  }

  /** One refresh at a time, so two never spend the user's daily requests on the same price. */
  refresh(opts: { force?: boolean; assetId?: number } = {}): Promise<void> {
    const job = this.chain.then(async () => {
      const source = this.source();
      if (source) await refreshPrices(this.deps.db, source, opts);
      await this.refreshRates();
    });
    this.chain = job.catch(() => undefined);
    return job;
  }

  /** Just the exchange rates, e.g. after a price typed in another currency. */
  refreshRates(): Promise<void> {
    return this.tryRates(() => refreshRates(this.deps.db, this.rates));
  }

  refreshInBackground(opts: { force?: boolean; assetId?: number } = {}): void {
    this.refresh(opts)
      .then(() => this.deps.onChanged?.())
      .catch((e: unknown) => console.error('[prices]', e instanceof Error ? e.message : e));
  }

  /** Rates are only ever missing for a while: the stored ones stay in use and the next sync retries. */
  private async tryRates(job: () => Promise<void>): Promise<void> {
    try {
      await job();
    } catch (e) {
      console.error('[rates]', e instanceof Error ? e.message : e);
    }
  }
}
