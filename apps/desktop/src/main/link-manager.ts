import {
  completeLink,
  getSetting,
  parseCallbackInput,
  setSetting,
  startLink,
  type CallbackParams,
  type ConnectionSyncResult,
  type Db,
  type EnableBankingClient,
  type PendingLink,
} from '@finanzas/core';
import type { LinkResult, PendingLinkView } from '../shared/ipc.ts';
import { maskIban } from './format.ts';
import { i18n } from '../shared/i18n/i18n.ts';

const PENDING_KEY = 'pending_link';
/** Bank login + SCA rarely takes longer; after this a stale attempt is ignored. */
export const PENDING_LINK_TTL_MS = 30 * 60_000;

export interface LinkManagerDeps {
  db: Db;
  client(): EnableBankingClient;
  /** Read on every link: the user can change it in Settings. */
  redirectUrl(): string;
  /** Language for the bank's login pages (ISO 639-1), where the bank supports it. */
  language?: () => string;
  openExternal(url: string): Promise<void> | void;
  /**
   * Must run right away: many banks only return full history on the first transactions request
   * after authorization (CaixaBank: exactly once), so it has to go through the sync engine.
   */
  syncConnection(connectionId: string): Promise<ConnectionSyncResult[]>;
  now?: () => Date;
}

/** Bank linking: start in the browser, finish from a deep link or a pasted URL. */
export class LinkManager {
  private completing: Promise<LinkResult> | null = null;
  private readonly now: () => Date;

  constructor(private readonly deps: LinkManagerDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async start(aspspName: string, country: string): Promise<PendingLinkView> {
    const { url, pending } = await startLink(this.deps.client(), {
      aspspName,
      country,
      redirectUrl: this.deps.redirectUrl(),
      language: this.deps.language?.(),
      now: this.now(),
    });
    this.save(pending);
    await this.deps.openExternal(url);
    return { aspspName: pending.aspsp.name, startedAt: pending.createdAt };
  }

  pending(): PendingLinkView | null {
    const p = this.load();
    return p ? { aspspName: p.aspsp.name, startedAt: p.createdAt } : null;
  }

  cancel(): void {
    this.save(null);
  }

  /** Accepts the pasted redirect URL / code, or params parsed from a deep link. */
  complete(input: string | CallbackParams): Promise<LinkResult> {
    // A deep link and a paste can race; the code is single-use, so run only once.
    if (this.completing) return this.completing;
    // Any web page can open a finanzas:// link, so one that isn't the answer to the link in
    // progress is refused, and that link stays in progress. A pasted code comes from the user.
    if (typeof input !== 'string') {
      const pending = this.load();
      if (pending && input.state !== pending.state) return Promise.reject(new Error(i18n.t('errors.link.wrongState')));
    }
    const run = this.doComplete(typeof input === 'string' ? parseCallbackInput(input) : input);
    this.completing = run;
    run.finally(() => {
      this.completing = null;
    }).catch(() => undefined);
    return run;
  }

  private async doComplete(params: CallbackParams): Promise<LinkResult> {
    const pending = this.load();
    if (!pending) {
      throw new Error(i18n.t('errors.link.noneInProgress'));
    }
    if (params.error) {
      this.save(null);
      throw new Error(i18n.t('errors.link.denied', { detail: params.errorDescription ?? params.error }));
    }
    if (!params.code) throw new Error(i18n.t('errors.link.noCode'));

    const result = await completeLink(this.deps.db, this.deps.client(), pending, params);
    this.save(null);

    let sync: ConnectionSyncResult | null = null;
    if (result.accounts.length > 0) {
      const [r] = await this.deps.syncConnection(result.connection.id);
      sync = r ?? null;
    }
    return {
      connectionId: result.connection.id,
      aspspName: result.connection.aspspName,
      reconnected: result.reconnected,
      accounts: result.accounts.map((a) => ({ name: a.displayName ?? a.name, ibanMasked: maskIban(a.iban) })),
      sync,
    };
  }

  private load(): PendingLink | null {
    const p = getSetting<PendingLink | null>(this.deps.db, PENDING_KEY);
    if (!p) return null;
    if (this.now().getTime() - new Date(p.createdAt).getTime() > PENDING_LINK_TTL_MS) return null;
    return p;
  }

  private save(p: PendingLink | null): void {
    setSetting(this.deps.db, PENDING_KEY, p);
  }
}
