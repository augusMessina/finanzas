import { EnableBankingError } from './errors.ts';
import { JwtSigner } from './jwt.ts';
import type {
  Aspsp,
  BalanceResource,
  CreateSessionResponse,
  EbTransaction,
  GetSessionResponse,
  PsuHeaders,
  PsuType,
  StartAuthRequest,
  StartAuthResponse,
  TransactionsPage,
  TransactionsQuery,
} from './types.ts';

export const DEFAULT_BASE_URL = 'https://api.enablebanking.com';

export interface EnableBankingClientOptions {
  applicationId: string;
  privateKeyPem: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Per-request timeout. The "longest" strategy can be slow. Default 120s. */
  timeoutMs?: number;
  /** Retries for network errors and 5xx (not 429). Default 2. */
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Called with every successful response body (used by the CLI's --record). */
  onResponse?: (info: { method: string; path: string; body: unknown }) => void;
}

interface RequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
  psuHeaders?: PsuHeaders;
}

/** What the sync engine needs from a bank API; lets tests swap in a fake. */
export interface AccountDataApi {
  getBalances(uid: string, psuHeaders?: PsuHeaders): Promise<BalanceResource[]>;
  getAllTransactions(
    uid: string,
    query: TransactionsQuery,
    psuHeaders?: PsuHeaders,
  ): Promise<EbTransaction[]>;
}

export class EnableBankingClient implements AccountDataApi {
  private readonly signer: JwtSigner;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: EnableBankingClientOptions) {
    this.signer = new JwtSigner({
      applicationId: opts.applicationId,
      privateKeyPem: opts.privateKeyPem,
    });
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async getAspsps(country?: string, psuType?: PsuType): Promise<Aspsp[]> {
    const res = await this.request<{ aspsps: Aspsp[] }>('GET', '/aspsps', {
      query: { country, psu_type: psuType, service: 'AIS' },
    });
    return res.aspsps;
  }

  startAuth(body: StartAuthRequest): Promise<StartAuthResponse> {
    return this.request('POST', '/auth', { body });
  }

  createSession(code: string): Promise<CreateSessionResponse> {
    return this.request('POST', '/sessions', { body: { code } });
  }

  getSession(sessionId: string): Promise<GetSessionResponse> {
    return this.request('GET', `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.request('DELETE', `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async getBalances(uid: string, psuHeaders?: PsuHeaders): Promise<BalanceResource[]> {
    const res = await this.request<{ balances: BalanceResource[] }>(
      'GET',
      `/accounts/${encodeURIComponent(uid)}/balances`,
      { psuHeaders },
    );
    return res.balances ?? [];
  }

  getTransactionsPage(
    uid: string,
    query: TransactionsQuery & { continuation_key?: string },
    psuHeaders?: PsuHeaders,
  ): Promise<TransactionsPage> {
    return this.request('GET', `/accounts/${encodeURIComponent(uid)}/transactions`, {
      query: { ...query },
      psuHeaders,
    });
  }

  /**
   * Follows `continuation_key` until it's null. Pages may be empty while still carrying a key,
   * and query params must stay identical between pages.
   */
  async getAllTransactions(
    uid: string,
    query: TransactionsQuery,
    psuHeaders?: PsuHeaders,
  ): Promise<EbTransaction[]> {
    const all: EbTransaction[] = [];
    let continuation: string | undefined;
    const seenKeys = new Set<string>();
    for (let page = 0; page < 1000; page++) {
      const res = await this.getTransactionsPage(
        uid,
        { ...query, continuation_key: continuation },
        psuHeaders,
      );
      all.push(...(res.transactions ?? []));
      const next = res.continuation_key ?? undefined;
      if (!next) return all;
      if (seenKeys.has(next)) {
        throw new EnableBankingError('Pagination loop detected (repeated continuation_key)', 0);
      }
      seenKeys.add(next);
      continuation = next;
    }
    throw new EnableBankingError('Too many transaction pages', 0);
  }

  private learnServerClock(res: Response): void {
    const date = res.headers.get('date');
    const serverMs = date ? Date.parse(date) : NaN;
    if (Number.isFinite(serverMs)) this.signer.setServerTime(serverMs);
  }

  private async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== '') url.searchParams.set(k, v);
    }

    let resignedForClock = false;
    for (let attempt = 0; ; attempt++) {
      let err: EnableBankingError;
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${await this.signer.token()}`,
          Accept: 'application/json',
          ...(opts.psuHeaders ?? {}),
        };
        if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        this.learnServerClock(res);
        const text = await res.text();
        const json = text ? safeJson(text) : undefined;
        if (res.ok) {
          this.opts.onResponse?.({ method, path, body: json });
          return json as T;
        }
        err = toApiError(res.status, json, text);
      } catch (e) {
        if (e instanceof EnableBankingError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        err = new EnableBankingError(`Network error: ${msg}`, 0, 'NETWORK_ERROR');
      }

      // A 401 about the JWT itself usually means the PC clock is off; the response's Date header
      // has just corrected our offset, so a freshly signed token should now be accepted.
      if (err.status === 401 && isJwtTimeError(err) && !resignedForClock) {
        resignedForClock = true;
        attempt--;
        continue;
      }
      if (!err.isTransient || err.isRateLimit || attempt >= this.maxRetries) throw err;
      await this.sleep(1000 * 3 ** attempt);
    }
  }
}

/** True for 401s caused by the token's timestamps (expired / not yet valid / bad iat). */
function isJwtTimeError(err: EnableBankingError): boolean {
  return /jwt|token/i.test(err.message) && /expir|not yet valid|iat|nbf|future|time/i.test(err.message);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toApiError(status: number, json: unknown, text: string): EnableBankingError {
  const body = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const code = typeof body.error === 'string' ? body.error : undefined;
  const message =
    (typeof body.message === 'string' && body.message) ||
    (text ? text.slice(0, 300) : `HTTP ${status}`);
  return new EnableBankingError(
    `Enable Banking ${status}${code ? ` ${code}` : ''}: ${message}`,
    status,
    code,
    body.detail,
  );
}
