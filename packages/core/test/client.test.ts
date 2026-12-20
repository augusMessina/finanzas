import { decodeProtectedHeader, importSPKI, jwtVerify } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import { EnableBankingClient } from '../src/enablebanking/client.ts';
import { EnableBankingError } from '../src/enablebanking/errors.ts';
import { JwtSigner } from '../src/enablebanking/jwt.ts';
import { fixture, testKeys } from './helpers.ts';

describe('JwtSigner', () => {
  it('signs RS256 JWTs with the Enable Banking claims', async () => {
    const keys = testKeys();
    const now = 1_780_000_000_000;
    const signer = new JwtSigner({ applicationId: 'app-123', privateKeyPem: keys.privatePem, now: () => now });
    const token = await signer.token();

    expect(decodeProtectedHeader(token)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'app-123' });
    const { payload } = await jwtVerify(token, await importSPKI(keys.publicPem, 'RS256'), {
      issuer: 'enablebanking.com',
      audience: 'api.enablebanking.com',
      currentDate: new Date(now),
    });
    expect(payload.iat).toBe(now / 1000);
    expect(payload.exp! - payload.iat!).toBe(3600);
  });

  it('accepts PKCS#1 keys and caps TTL at 24h', async () => {
    const signer = new JwtSigner({ applicationId: 'a', privateKeyPem: testKeys().pkcs1Pem, ttlSeconds: 999_999 });
    const token = await signer.token();
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(86_400);
  });

  it('caches the token until close to expiry', async () => {
    let now = 1_780_000_000_000;
    const signer = new JwtSigner({ applicationId: 'a', privateKeyPem: testKeys().privatePem, now: () => now });
    const t1 = await signer.token();
    now += 30 * 60_000;
    expect(await signer.token()).toBe(t1);
    now += 26 * 60_000; // 4 minutes left → refresh
    expect(await signer.token()).not.toBe(t1);
  });

  it('shifts token timestamps by the server clock offset, ignoring small skew', async () => {
    const local = 1_780_000_000_000;
    const signer = new JwtSigner({ applicationId: 'a', privateKeyPem: testKeys().privatePem, now: () => local });
    const decode = (t: string) => JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString());

    signer.setServerTime(local + 20_000);
    expect(signer.clockOffsetMs).toBe(0);

    const t1 = await signer.token();
    signer.setServerTime(local + 3_600_000); // PC clock one hour behind
    expect(signer.clockOffsetMs).toBe(3_600_000);
    const t2 = await signer.token();
    expect(t2).not.toBe(t1);
    expect(decode(t2).iat).toBe(local / 1000 + 3600);
  });
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeClient(fetchImpl: typeof fetch, extra: Partial<ConstructorParameters<typeof EnableBankingClient>[0]> = {}) {
  return new EnableBankingClient({
    applicationId: 'app',
    privateKeyPem: testKeys().privatePem,
    fetch: fetchImpl,
    sleep: async () => {},
    ...extra,
  });
}

describe('EnableBankingClient', () => {
  it('follows continuation keys through empty pages with identical params', async () => {
    const pages: Record<string, unknown> = {
      '': fixture('transactions-page1.json'),
      'page-2': fixture('transactions-page2.json'),
      'page-3': fixture('transactions-page3.json'),
    };
    const urls: URL[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      urls.push(url);
      return jsonResponse(pages[url.searchParams.get('continuation_key') ?? '']);
    });
    const txs = await makeClient(fetchMock as typeof fetch).getAllTransactions('uid-1', {
      date_from: '2026-11-01',
      date_to: '2026-11-30',
      strategy: 'default',
    });

    expect(txs).toHaveLength(7);
    expect(urls).toHaveLength(3);
    for (const u of urls) {
      expect(u.pathname).toBe('/accounts/uid-1/transactions');
      expect(u.searchParams.get('date_from')).toBe('2026-11-01');
      expect(u.searchParams.get('date_to')).toBe('2026-11-30');
      expect(u.searchParams.get('strategy')).toBe('default');
    }
    expect(urls.map((u) => u.searchParams.get('continuation_key'))).toEqual([null, 'page-2', 'page-3']);
  });

  it('detects a pagination loop', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ transactions: [], continuation_key: 'same' }));
    await expect(makeClient(fetchMock as typeof fetch).getAllTransactions('u', {})).rejects.toThrow(/loop/);
  });

  it('sends the bearer JWT and PSU headers', async () => {
    let headers: Record<string, string> = {};
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      headers = init!.headers as Record<string, string>;
      return jsonResponse(fixture('balances.json'));
    });
    const balances = await makeClient(fetchMock as typeof fetch).getBalances('u', { 'Psu-Ip-Address': '1.2.3.4' });
    expect(balances).toHaveLength(2);
    expect(headers.Authorization).toMatch(/^Bearer ey/);
    expect(headers['Psu-Ip-Address']).toBe('1.2.3.4');
  });

  it('turns 429 into a rate-limit error without retrying', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ code: 429, message: 'Rate limit', error: 'ASPSP_RATE_LIMIT_EXCEEDED' }, 429),
    );
    const err = await makeClient(fetchMock as typeof fetch).getBalances('u').catch((e) => e);
    expect(err).toBeInstanceOf(EnableBankingError);
    expect(err.isRateLimit).toBe(true);
    expect(err.code).toBe('ASPSP_RATE_LIMIT_EXCEEDED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries 5xx and network errors, then succeeds', async () => {
    let n = 0;
    const fetchMock = vi.fn(async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      if (n === 2) return jsonResponse({ error: 'ASPSP_ERROR', message: 'bank down' }, 502);
      return jsonResponse(fixture('balances.json'));
    });
    const sleep = vi.fn(async (_ms: number) => {});
    const res = await makeClient(fetchMock as typeof fetch, { sleep }).getBalances('u');
    expect(res).toHaveLength(2);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
  });

  it('does not retry 4xx and classifies dead sessions', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'EXPIRED_SESSION', message: 'Session expired' }, 401));
    const err = await makeClient(fetchMock as typeof fetch).getBalances('u').catch((e) => e);
    expect(err.isSessionDead).toBe(true);
    expect(err.message).toContain('EXPIRED_SESSION');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('posts /auth with JSON body and reports responses to onResponse', async () => {
    const seen: string[] = [];
    let body: any;
    const fetchMock = vi.fn(async (_u: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init!.body));
      return jsonResponse({ url: 'https://bank/auth', authorization_id: 'x' });
    });
    const client = makeClient(fetchMock as typeof fetch, { onResponse: (r) => seen.push(`${r.method} ${r.path}`) });
    const res = await client.startAuth({
      access: { valid_until: '2027-01-01T00:00:00Z' },
      aspsp: { name: 'CaixaBank', country: 'ES' },
      state: 's',
      redirect_url: 'https://example.com/cb',
      psu_type: 'personal',
    });
    expect(res.url).toBe('https://bank/auth');
    expect(body.aspsp).toEqual({ name: 'CaixaBank', country: 'ES' });
    expect(seen).toEqual(['POST /auth']);
  });

  it('recovers from "JWT expired" caused by a PC clock that is an hour behind', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const serverNow = Date.UTC(2026, 11, 3, 12, 0, 0);
      vi.setSystemTime(serverNow - 3_600_000);
      const exps: number[] = [];
      const fetchMock = vi.fn(async (_u: unknown, init?: RequestInit) => {
        const token = String((init!.headers as Record<string, string>).Authorization).slice(7);
        const exp = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).exp;
        exps.push(exp);
        const headers = { 'Content-Type': 'application/json', Date: new Date(serverNow).toUTCString() };
        if (exp * 1000 <= serverNow) {
          return new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401, headers });
        }
        return new Response(JSON.stringify({ aspsps: [] }), { status: 200, headers });
      });
      await expect(makeClient(fetchMock as typeof fetch).getAspsps('ES')).resolves.toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(exps[1]! * 1000).toBe(serverNow + 3_600_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not loop on a 401 that persists after re-signing', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'JWT expired' }, 401));
    const err = await makeClient(fetchMock as typeof fetch).getAspsps().catch((e) => e);
    expect(err.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
