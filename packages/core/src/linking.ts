import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from './db/client.ts';
import { accounts, connections, type Account, type Connection } from './db/schema.ts';
import type { EnableBankingClient } from './enablebanking/client.ts';
import type { Aspsp, AccountResource, PsuType } from './enablebanking/types.ts';
import { normalizeIban } from './sync/normalize.ts';

const DEFAULT_CONSENT_SECONDS = 90 * 86_400;
/** Ask for slightly less than the bank's maximum so clock skew doesn't get the request rejected. */
const CONSENT_MARGIN_SECONDS = 3600;

/** State to keep between starting a link and receiving the callback code. */
export interface PendingLink {
  state: string;
  aspsp: { name: string; country: string };
  psuType: PsuType;
  requiredPsuHeaders: string[];
  validUntil: string;
  createdAt: string;
}

export interface StartLinkOptions {
  aspspName: string;
  country: string;
  redirectUrl: string;
  psuType?: PsuType;
  language?: string;
  now?: Date;
}

export async function findAspsp(
  client: EnableBankingClient,
  name: string,
  country: string,
  psuType: PsuType = 'personal',
): Promise<Aspsp> {
  const list = await client.getAspsps(country, psuType);
  const wanted = name.trim().toLowerCase();
  const found = list.find((a) => a.name.toLowerCase() === wanted);
  if (found) return found;
  const similar = list.filter((a) => a.name.toLowerCase().includes(wanted)).map((a) => a.name);
  throw new Error(
    `Bank "${name}" not found in ${country}.` +
      (similar.length ? ` Did you mean: ${similar.join(', ')}?` : ''),
  );
}

/** Starts the bank authorization. Send the user to `url`; keep `pending` until the callback. */
export async function startLink(
  client: EnableBankingClient,
  opts: StartLinkOptions,
): Promise<{ url: string; pending: PendingLink }> {
  const psuType = opts.psuType ?? 'personal';
  const now = opts.now ?? new Date();
  const aspsp = await findAspsp(client, opts.aspspName, opts.country, psuType);
  const maxSeconds = aspsp.maximum_consent_validity ?? DEFAULT_CONSENT_SECONDS;
  const validUntil = new Date(
    now.getTime() + Math.max(maxSeconds - CONSENT_MARGIN_SECONDS, 3600) * 1000,
  ).toISOString();
  const state = randomUUID();

  const res = await client.startAuth({
    access: { valid_until: validUntil, balances: true, transactions: true },
    aspsp: { name: aspsp.name, country: aspsp.country },
    state,
    redirect_url: opts.redirectUrl,
    psu_type: psuType,
    language: opts.language ?? 'en',
  });

  return {
    url: res.url,
    pending: {
      state,
      aspsp: { name: aspsp.name, country: aspsp.country },
      psuType,
      requiredPsuHeaders: aspsp.required_psu_headers ?? [],
      validUntil,
      createdAt: now.toISOString(),
    },
  };
}

export interface CallbackParams {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

/** Accepts a full redirect URL, a query string, or a bare code (what the user pastes). */
export function parseCallbackInput(input: string): CallbackParams {
  const s = input.trim();
  if (!s) return {};
  if (!/[?&=]/.test(s)) return { code: s };
  const query = s.includes('?') ? s.slice(s.indexOf('?') + 1) : s;
  const p = new URLSearchParams(query.split('#')[0]);
  return {
    code: p.get('code') ?? undefined,
    state: p.get('state') ?? undefined,
    error: p.get('error') ?? undefined,
    errorDescription: p.get('error_description') ?? undefined,
  };
}

export interface CompleteLinkResult {
  connection: Connection;
  accounts: Account[];
  /** True when this replaced the session of an existing connection. */
  reconnected: boolean;
}

/**
 * Exchanges the callback code for a session and stores/updates the connection and accounts.
 * Accounts are matched to existing ones by identification hash or IBAN, so a reconnect keeps
 * their history; every matched account is flagged to fetch the longest history on the next sync.
 */
export async function completeLink(
  db: Db,
  client: EnableBankingClient,
  pending: PendingLink,
  callback: CallbackParams,
): Promise<CompleteLinkResult> {
  if (callback.error) {
    throw new Error(
      `Bank authorization failed: ${callback.error}${callback.errorDescription ? ` (${callback.errorDescription})` : ''}`,
    );
  }
  if (!callback.code) throw new Error('No authorization code provided');
  if (callback.state && callback.state !== pending.state) {
    throw new Error('State mismatch: this code belongs to a different link attempt');
  }

  const session = await client.createSession(callback.code);
  const validUntil = session.access?.valid_until ?? pending.validUntil;
  const { name, country } = pending.aspsp;

  const { result, oldSessionId } = db.transaction((tx) => {
    const existing = tx
      .select()
      .from(connections)
      .where(
        and(
          eq(connections.aspspName, name),
          eq(connections.aspspCountry, country),
          eq(connections.psuType, pending.psuType),
        ),
      )
      .get();

    let connectionId: string;
    let oldSessionId: string | null = null;
    const connFields = {
      sessionId: session.session_id,
      status: 'active',
      validUntil,
      requiredPsuHeaders: pending.requiredPsuHeaders,
      backoffUntil: null,
      consecutiveFailures: 0,
    };
    if (existing) {
      connectionId = existing.id;
      oldSessionId = existing.sessionId !== session.session_id ? existing.sessionId : null;
      tx.update(connections).set(connFields).where(eq(connections.id, connectionId)).run();
      // uids from the old session are dead; matched accounts get new ones below.
      tx.update(accounts).set({ uid: null }).where(eq(accounts.connectionId, connectionId)).run();
    } else {
      connectionId = randomUUID();
      tx.insert(connections)
        .values({
          id: connectionId,
          aspspName: name,
          aspspCountry: country,
          psuType: pending.psuType,
          ...connFields,
        })
        .run();
    }

    const all = tx.select().from(accounts).all();
    const linked: Account[] = [];
    const claimed = new Set<string>();
    for (const res of session.accounts ?? []) {
      const hashes = accountHashes(res);
      const iban = normalizeIban(res.account_id?.iban ?? null);
      const match = findAccountMatch(all, claimed, iban, hashes);
      const fields = {
        connectionId,
        uid: res.uid,
        iban: iban ?? match?.iban ?? null,
        name: res.name ?? res.product ?? res.details ?? match?.name ?? null,
        currency: res.currency ?? match?.currency ?? 'EUR',
        cashAccountType: res.cash_account_type ?? null,
        product: res.product ?? null,
        // The latest session is authoritative; merging could mix in another account's hashes.
        identificationHashes: hashes,
        needsFullHistory: true,
      };
      const row = match
        ? tx.update(accounts).set(fields).where(eq(accounts.id, match.id)).returning().get()
        : tx.insert(accounts).values({ id: randomUUID(), ...fields }).returning().get();
      if (!match) all.push(row);
      claimed.add(row.id);
      linked.push(row);
    }

    const connection = tx.select().from(connections).where(eq(connections.id, connectionId)).get()!;
    return { result: { connection, accounts: linked, reconnected: !!existing }, oldSessionId };
  });

  if (oldSessionId) {
    // Best effort: close the superseded consent at the bank.
    await client.deleteSession(oldSessionId).catch(() => undefined);
  }
  return result;
}

/**
 * Finds the stored account a session account corresponds to.
 *
 * IBAN wins. Identification hashes are only a fallback for accounts without an IBAN, and only
 * "strong" ones count: some banks (Openbank) include a hash of just bank + holder name, which is
 * identical for two accounts of the same person. Each stored account can be claimed once per
 * session, and never by an account with a different IBAN.
 */
export function findAccountMatch(
  all: Account[],
  claimed: Set<string>,
  iban: string | null,
  hashes: string[],
): Account | undefined {
  const free = all.filter((a) => !claimed.has(a.id));
  if (iban) {
    const byIban = free.find((a) => a.iban === iban);
    if (byIban) return byIban;
  }
  const strong = hashes.filter(isStrongHash);
  if (strong.length === 0) return undefined;
  return free.find(
    (a) =>
      (iban == null || a.iban == null || a.iban === iban) &&
      a.identificationHashes.some((h) => strong.includes(h)),
  );
}

/**
 * Enable Banking hashes look like `base64(JSON list of field paths).digest`. A hash built only from
 * names/bank (no account identifier) doesn't distinguish accounts. Unknown formats count as strong.
 */
export function isStrongHash(hash: string): boolean {
  const dot = hash.indexOf('.');
  if (dot <= 0) return true;
  let spec: unknown;
  try {
    spec = JSON.parse(Buffer.from(hash.slice(0, dot), 'base64').toString('utf8'));
  } catch {
    return true;
  }
  if (!Array.isArray(spec)) return true;
  const fields = spec.flat(Infinity).map(String);
  const weak = new Set(['account', 'aspsp_name', 'aspsp_country', 'name', 'currency']);
  return fields.some((f) => !weak.has(f));
}

function accountHashes(res: AccountResource): string[] {
  const hs = [res.identification_hash, ...(res.identification_hashes ?? [])].filter(
    (h): h is string => !!h,
  );
  return [...new Set(hs)];
}
