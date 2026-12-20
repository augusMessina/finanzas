import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, setSetting, type ConnectionSyncResult } from '@finanzas/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/shared/i18n/i18n.ts';
import { channels } from '../src/shared/ipc.ts';
import { CHANNEL_NAMES } from '../src/shared/channel-names.ts';
import { createHandlers, describeCredentialError, readSettings, type ApiContext } from '../src/main/api.ts';
import { findDeepLink, parseDeepLink } from '../src/main/deeplink.ts';
import { maskIban } from '../src/main/format.ts';
import { invoke } from '../src/main/ipc.ts';
import { LinkManager, PENDING_LINK_TTL_MS } from '../src/main/link-manager.ts';
import { SyncScheduler } from '../src/main/scheduler.ts';
import { PriceService } from '../src/main/prices.ts';
import { maskId, PriceKeyStore, SecretStore, validatePrivateKey, type Encryptor } from '../src/main/secrets.ts';
import { initialBounds } from '../src/main/window-state.ts';
import { EnableBankingError, PriceError, type PriceSource, type RateSource } from '@finanzas/core';

const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const fakeEnc = (strong = true): Encryptor => ({
  isAvailable: async () => true,
  encrypt: async (s) => Buffer.from(s.split('').reverse().join(''), 'utf8'),
  decrypt: async (b) => ({ result: b.toString('utf8').split('').reverse().join(''), reEncrypt: false }),
  isStrong: () => strong,
});
const tmp = () => mkdtempSync(join(tmpdir(), 'finanzas-test-'));

// The messages below are checked in Spanish.
beforeAll(() => setLanguage('es', 'es-ES'));

describe('channel lists', () => {
  it('preload names match the contract', () => {
    expect([...CHANNEL_NAMES].sort()).toEqual(Object.keys(channels).sort());
  });
});

describe('SecretStore', () => {
  it('round-trips encrypted, never writes the key in clear', async () => {
    const file = join(tmp(), 'credentials.json');
    const store = new SecretStore(file, fakeEnc());
    expect(await store.init()).toBeNull();
    await store.save({ applicationId: 'app-id-1234', privateKeyPem: pem });
    expect(readFileSync(file, 'utf8')).not.toContain('PRIVATE KEY');
    const again = new SecretStore(file, fakeEnc());
    expect(await again.init()).toEqual({ applicationId: 'app-id-1234', privateKeyPem: pem });
    expect(again.current()).toEqual({ applicationId: 'app-id-1234', privateKeyPem: pem });
    store.clear();
    expect(await new SecretStore(file, fakeEnc()).init()).toBeNull();
  });

  it('treats undecryptable files as not configured, re-encrypts on key rotation', async () => {
    const file = join(tmp(), 'credentials.json');
    await new SecretStore(file, fakeEnc()).save({ applicationId: 'a', privateKeyPem: pem });
    const broken: Encryptor = { ...fakeEnc(), decrypt: async () => { throw new Error('other user'); } };
    expect(await new SecretStore(file, broken).init()).toBeNull();

    const encrypt = vi.fn(fakeEnc().encrypt);
    const rotating: Encryptor = { ...fakeEnc(), encrypt, decrypt: async (b) => ({ ...(await fakeEnc().decrypt(b)), reEncrypt: true }) };
    expect(await new SecretStore(file, rotating).init()).toMatchObject({ applicationId: 'a' });
    expect(encrypt).toHaveBeenCalledTimes(1);
  });

  it('refuses to save without OS encryption, and validates keys', async () => {
    const store = new SecretStore(join(tmp(), 'c.json'), { ...fakeEnc(), isAvailable: async () => false });
    await expect(store.save({ applicationId: 'a', privateKeyPem: pem })).rejects.toThrow(/cifrado/);
    expect(() => validatePrivateKey('hello')).toThrow(/PEM/);
    expect(() => validatePrivateKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----')).toThrow(/leer/);
    const short = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(() => validatePrivateKey(short)).toThrow(/corta/);
    expect(() => validatePrivateKey(pem)).not.toThrow();
  });

  it('masks ids and IBANs', () => {
    expect(maskId('1234abcd-0000-4000-8000-000000000abc')).toBe('1234…0abc');
    expect(maskIban('ES12 0000 0000 0000 0000 1234')).toBe('ES12 •••• 1234');
    expect(maskIban(null)).toBeNull();
  });
});

describe('deep links', () => {
  it('finds and parses finanzas://callback', () => {
    expect(findDeepLink(['C:\\Finanzas.exe', '--flag', 'finanzas://callback?code=abc&state=s1'])).toBe('finanzas://callback?code=abc&state=s1');
    expect(findDeepLink(['app', 'https://x'])).toBeNull();
    expect(parseDeepLink('finanzas://callback?code=abc&state=s1')).toMatchObject({ code: 'abc', state: 's1' });
    expect(parseDeepLink('finanzas://callback/?error=access_denied')).toMatchObject({ error: 'access_denied' });
    expect(parseDeepLink('finanzas:///callback?code=x')).toMatchObject({ code: 'x' });
    expect(parseDeepLink('finanzas://other?code=x')).toBeNull();
    expect(parseDeepLink('finanzas://callback')).toBeNull();
    expect(parseDeepLink('https://evil/callback?code=x')).toBeNull();
    expect(parseDeepLink('not a url')).toBeNull();
  });
});

describe('IPC invoke', () => {
  const handlers = { 'summary:monthly': vi.fn((a: string, b: string) => [a, b]), 'sync:now': vi.fn(() => 'ok'), 'rules:delete': vi.fn(() => { throw new Error('boom'); }) } as any;
  const trusted = (u: string) => u.startsWith('file:///app/');
  const ev = (url: string) => ({ senderFrame: { url } });

  it('validates sender, arguments and wraps errors', async () => {
    expect(await invoke('summary:monthly', handlers, ev('file:///app/index.html'), ['2026-01', '2026-11'], trusted)).toEqual({ ok: true, data: ['2026-01', '2026-11'] });
    expect(await invoke('summary:monthly', handlers, ev('https://evil.com'), ['2026-01', '2026-11'], trusted)).toEqual({ ok: false, error: 'Untrusted origin' });
    expect(await invoke('summary:monthly', handlers, { senderFrame: null }, [], trusted)).toMatchObject({ ok: false });
    const bad = await invoke('summary:monthly', handlers, ev('file:///app/x'), ['2026-1', 5], trusted);
    expect(bad.ok).toBe(false);
    expect(handlers['summary:monthly']).toHaveBeenCalledTimes(1);
    expect(await invoke('rules:delete', handlers, ev('file:///app/x'), [3], trusted)).toEqual({ ok: false, error: 'boom' });
  });

  it('accepts omitted optional args and rejects extra keys', async () => {
    expect(await invoke('sync:now', handlers, ev('file:///app/x'), [undefined], trusted)).toEqual({ ok: true, data: 'ok' });
    expect((await invoke('sync:now', handlers, ev('file:///app/x'), [{ connectionIds: ['a'], evil: 1 }], trusted)).ok).toBe(false);
  });
});

describe('SyncScheduler', () => {
  function setup(hours = 6) {
    let resolveRun: ((r: ConnectionSyncResult[]) => void) | null = null;
    const calls: [string, string[] | undefined][] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const states: boolean[] = [];
    const s = new SyncScheduler({
      run: (mode, ids) => {
        calls.push([mode, ids]);
        return new Promise((r) => (resolveRun = r));
      },
      intervalHours: () => hours,
      onState: (st) => states.push(st.running),
      now: () => new Date('2026-12-01T10:00:00Z'),
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimer: () => {},
    });
    const finish = async () => { resolveRun!([]); await new Promise((r) => setTimeout(r, 0)); };
    return { s, calls, timers, states, finish };
  }

  it('coalesces full syncs, queues targeted ones, then schedules the next background sync', async () => {
    const { s, calls, timers, finish } = setup();
    const a = s.sync('present');
    const b = s.sync('present');
    expect(a).toBe(b);
    s.sync('present', ['conn-new']); // e.g. right after linking: must still run
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([['present', undefined]]);
    await finish();
    expect(calls).toEqual([['present', undefined], ['present', ['conn-new']]]);
    await finish();
    expect(s.getState().running).toBe(false);
    const last = timers.at(-1)!;
    expect(last.ms).toBe(6 * 3_600_000);
    expect(s.getState().nextAutoSyncAt).toBe('2026-12-01T16:00:00.000Z');
    last.fn();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.at(-1)).toEqual(['background', undefined]);
  });

  it('plans the next automatic sync from the last sync before restart', () => {
    const timers: number[] = [];
    const s = new SyncScheduler({
      run: async () => [],
      intervalHours: () => 6,
      onState: () => {},
      lastFinishedAt: '2026-12-01T08:00:00Z',
      now: () => new Date('2026-12-01T10:00:00Z'),
      setTimer: (_fn, ms) => { timers.push(ms); return 1; },
      clearTimer: () => {},
    });
    expect(s.getState().lastFinishedAt).toBe('2026-12-01T08:00:00Z');
    s.reschedule();
    expect(timers).toEqual([4 * 3_600_000]);
  });

  it('does not schedule when auto-sync is off', async () => {
    const { s, finish } = setup(0);
    s.sync('present');
    await new Promise((r) => setTimeout(r, 0));
    await finish();
    expect(s.getState().nextAutoSyncAt).toBeNull();
  });
});

describe('LinkManager', () => {
  function setup(now = new Date('2026-12-01T10:00:00Z')) {
    const db = openDatabase(':memory:', { seed: false });
    const session = {
      session_id: 's1',
      accounts: [{ uid: 'u1', identification_hash: 'h1', account_id: { iban: 'ES1200000000000000001234' }, name: 'Cuenta' }],
      aspsp: { name: 'CaixaBank', country: 'ES' },
      psu_type: 'personal',
      access: { valid_until: '2027-05-30T00:00:00Z' },
    };
    const client = {
      getAspsps: vi.fn(async () => [{ name: 'CaixaBank', country: 'ES', maximum_consent_validity: 15552000 }]),
      startAuth: vi.fn(async () => ({ url: 'https://bank.example/login', authorization_id: 'a' })),
      createSession: vi.fn(async () => session),
      deleteSession: vi.fn(async () => {}),
    } as any;
    const opened: string[] = [];
    const synced: string[] = [];
    let clock = now;
    const lm = new LinkManager({
      db,
      client: () => client,
      redirectUrl: () => 'https://example.dev/callback',
      openExternal: (u) => { opened.push(u); },
      syncConnection: async (id) => { synced.push(id); return [{ connectionId: id, aspspName: 'CaixaBank', status: 'ok', accounts: [] }]; },
      now: () => clock,
    });
    return { db, lm, client, opened, synced, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
  }

  it('starts in the browser, completes from a pasted URL and syncs immediately', async () => {
    const { lm, client, opened, synced } = setup();
    const p = await lm.start('caixabank', 'ES');
    expect(p.aspspName).toBe('CaixaBank');
    expect(opened).toEqual(['https://bank.example/login']);
    const state = client.startAuth.mock.calls[0][0].state;
    expect(client.startAuth.mock.calls[0][0].redirect_url).toBe('https://example.dev/callback');
    expect(lm.pending()).not.toBeNull();

    const r = await lm.complete(`https://example.dev/callback?code=c1&state=${state}`);
    expect(r).toMatchObject({ aspspName: 'CaixaBank', reconnected: false, accounts: [{ name: 'Cuenta', ibanMasked: 'ES12 •••• 1234' }] });
    expect(synced).toEqual([r.connectionId]);
    expect(lm.pending()).toBeNull();
  });

  it('runs once when a deep link and a paste race', async () => {
    const { lm, client } = setup();
    await lm.start('CaixaBank', 'ES');
    const state = client.startAuth.mock.calls[0][0].state;
    const [a, b] = await Promise.all([lm.complete({ code: 'c1', state }), lm.complete('c1')]);
    expect(a).toBe(b);
    expect(client.createSession).toHaveBeenCalledTimes(1);
  });

  it('refuses deep links without the state of the link in progress, which goes on', async () => {
    const { lm, client } = setup();
    await lm.start('CaixaBank', 'ES');
    const state = client.startAuth.mock.calls[0][0].state;
    for (const forged of [{ code: 'x' }, { code: 'x', state: 'other' }, { error: 'x', errorDescription: 'call us' }]) {
      await expect(lm.complete(forged)).rejects.toThrow(/no corresponde/);
    }
    expect(client.createSession).not.toHaveBeenCalled();
    expect(lm.pending()).not.toBeNull();
    await expect(lm.complete({ code: 'c1', state })).resolves.toMatchObject({ aspspName: 'CaixaBank' });
  });

  it('rejects without a pending link, after expiry, and on bank errors', async () => {
    const { lm, client, tick } = setup();
    await expect(lm.complete('c1')).rejects.toThrow(/en curso/);
    await lm.start('CaixaBank', 'ES');
    await expect(lm.complete({ error: 'access_denied', state: client.startAuth.mock.calls[0][0].state })).rejects.toThrow(/no autorizó/);
    await lm.start('CaixaBank', 'ES');
    tick(PENDING_LINK_TTL_MS + 1000);
    await expect(lm.complete('c1')).rejects.toThrow(/en curso/);
  });
});

/** One euro is two dollars; francs are down. */
const fakeRates: RateSource = { rates: async (c, from) => { if (c !== 'USD') throw new Error('down'); return [{ date: from, rate: 2 }]; } };
/** Accepts the key "good-key" and knows one fund. */
const fakePrices = (key: string): PriceSource => ({
  checkKey: async () => { if (key !== 'good-key') throw new PriceError('badKey'); },
  find: async (isin) => ({ isin, symbol: 'F.EUFUND', name: 'World fund', currency: 'EUR', price: 60, date: '2026-12-14' }),
  dailyPrices: async () => [{ date: '2026-12-14', price: 60 }],
});

describe('API handlers', () => {
  function ctx(over: Partial<ApiContext> = {}): ApiContext {
    const db = openDatabase(':memory:');
    const priceKeys = new PriceKeyStore(join(tmp(), 'p.json'), fakeEnc());
    return {
      db,
      priceKeys,
      prices: new PriceService({ db, keys: priceKeys, makeSource: fakePrices, rates: fakeRates }),
      updates: null,
      secrets: new SecretStore(join(tmp(), 'c.json'), fakeEnc()),
      client: () => { throw new Error('not configured'); },
      makeClient: () => ({ getAspsps: async () => [] }) as any,
      scheduler: { sync: async () => [], getState: () => ({}) } as any,
      links: {} as any,
      pickKeyFile: async () => pem,
      onSecretsChanged: vi.fn(),
      onSettingsChanged: vi.fn(),
      importDatabase: async () => null,
      exportBackup: async () => false,
      exportCsv: async () => null,
      exportForAi: async () => null,
      askAi: async () => ({ count: 0 }),
      openDataFolder: async () => {},
      info: () => ({ version: '0.1.0', platform: 'linux', dataPath: ':memory:', dev: true, systemLanguages: ['en-US'], systemLocale: 'en-US' }),
      ...over,
    };
  }

  it('onboarding: picks the key, tests it and stores it', async () => {
    const c = ctx();
    await c.secrets.init();
    const h = createHandlers(c);
    expect(await h['secrets:status']()).toMatchObject({ configured: false });
    const st = await h['secrets:setup']({ applicationId: '1234abcd-0000-4000-8000-000000000abc' });
    expect(st).toEqual({ configured: true, applicationId: '1234…0abc', strongEncryption: true });
    expect(c.onSecretsChanged).toHaveBeenCalled();
  });

  it('onboarding: cancelled dialog and rejected credentials', async () => {
    expect(await createHandlers(ctx({ pickKeyFile: async () => null }))['secrets:setup']({ applicationId: '1234abcd-0000-4000-8000-000000000abc' })).toBeNull();
    const rejecting = ctx({ makeClient: () => ({ getAspsps: async () => { throw new EnableBankingError('x', 401, 'UNAUTHORIZED'); } }) as any });
    await expect(createHandlers(rejecting)['secrets:setup']({ applicationId: '1234abcd-0000-4000-8000-000000000abc' })).rejects.toThrow(/rechazó/);
    expect(rejecting.secrets.current()).toBeNull();
    expect(describeCredentialError(new EnableBankingError('x', 0))).toMatch(/internet/);
  });

  it('settings round-trip with defaults', async () => {
    const c = ctx();
    const h = createHandlers(c);
    expect(await h['settings:get']()).toEqual({ autoSyncHours: 6, theme: 'system', language: 'system', checkUpdates: true, callbackUrl: null, aiChat: null, aiIntroSeen: false });
    expect(await h['settings:update']({ autoSyncHours: 12 })).toEqual({ autoSyncHours: 12, theme: 'system', language: 'system', checkUpdates: true, callbackUrl: null, aiChat: null, aiIntroSeen: false });
    expect(readSettings(c.db).autoSyncHours).toBe(12);
    expect(c.onSettingsChanged).toHaveBeenCalledWith({ autoSyncHours: 12, theme: 'system', language: 'system', checkUpdates: true, callbackUrl: null, aiChat: null, aiIntroSeen: false });
  });

  it('remembers the AI chat and rejects unknown ones', async () => {
    const c = ctx();
    const h = createHandlers(c);
    await h['settings:update']({ aiChat: 'gemini' });
    expect(readSettings(c.db).aiChat).toBe('gemini');
    // Stored values that can't be right (an imported file) fall back to the defaults.
    setSetting(c.db, 'app.settings', { autoSyncHours: 'x', theme: 7, callbackUrl: 'file:///x', language: 'fr' });
    expect(readSettings(c.db)).toMatchObject({ autoSyncHours: 6, theme: 'system', callbackUrl: null, language: 'fr' });
    expect(() => channels['settings:update'].parse([{ aiChat: 'bard' }])).toThrow();
    expect(channels['data:askAi'].parse([null])).toEqual([null]);
  });

  it('investments: a key, a lookup, units × price', async () => {
    const c = ctx();
    const h = createHandlers(c);
    expect(await h['prices:status']()).toMatchObject({ configured: false });
    await expect(h['assets:lookup']('IE00B03HD191')).rejects.toThrow(/noKey/);
    await expect(h['prices:setKey']('wrong-key')).rejects.toThrow(/badKey/);
    expect(c.priceKeys.current()).toBeNull();
    await h['prices:setKey'](' good-key ');
    expect(c.priceKeys.current()).toEqual({ apiKey: 'good-key' });
    expect(JSON.stringify(await h['prices:status']())).not.toContain('good-key');

    await expect(h['assets:lookup']('nope')).rejects.toThrow(/badIsin/);
    const l = await h['assets:lookup']('ie00b03hd191');
    const [a] = await h['assets:createInvestment']({ name: l.name, isin: l.isin, symbol: l.symbol, date: '2026-12-01', unitsMicro: 2_500_000 });
    expect(a).toMatchObject({ name: 'World fund', latestPrice: 60, latestValueCents: 15_000, priceError: null });
    expect((await h['assets:addTrade'](a!.id, '2026-12-10', -500_000))[0]).toMatchObject({ latestValueCents: 12_000 });
    h['prices:clearKey']();
    expect((await h['prices:refresh']())[0]).toMatchObject({ latestValueCents: 12_000 });
  });

  it('a price key from the environment wins, and is read-only', async () => {
    const c = ctx();
    const h = createHandlers(c);
    await h['prices:setKey']('good-key');
    c.priceKeys.useEnv(' env-key-123456 ');
    expect(await h['prices:status']()).toMatchObject({ configured: true, maskedKey: 'env-…3456', fromEnv: true });
    await expect(h['prices:setKey']('good-key')).rejects.toThrow(/entorno/);
    expect(() => h['prices:clearKey']()).toThrow(/entorno/);
    c.priceKeys.useEnv('');
    expect(c.priceKeys.current()).toEqual({ apiKey: 'good-key' });
    expect(await h['prices:status']()).toMatchObject({ fromEnv: false });
  });

  it('investments work without a key, with typed prices', async () => {
    const h = createHandlers(ctx());
    const [a] = await h['assets:createInvestment']({ name: 'Fund', isin: 'ES0165242001', date: '2026-12-01', unitsMicro: 1_000_000, price: { date: '2026-12-10', price: 1.5314 } });
    expect(a).toMatchObject({ latestValueCents: 153, priceError: null });
  });

  it('converts other currencies, and says so when it cannot', async () => {
    const c = ctx();
    const h = createHandlers(c);
    const n = { name: 'Fund', isin: 'ES0165242001', date: '2026-12-01', unitsMicro: 10_000_000 };
    const [usd] = await h['assets:createInvestment']({ ...n, currency: 'USD', price: { date: '2026-12-10', price: 30 } });
    expect(usd).toMatchObject({ latestPrice: 30, latestPriceCurrency: 'USD', latestPriceEur: 15, latestValueCents: 15_000 });
    expect((await h['assets:setPrice'](usd!.id, '2026-12-11', 30, 'CHF'))[0]).toMatchObject({ latestPriceCurrency: 'CHF', latestPriceEur: null });
    expect((await h['assets:setPrice'](usd!.id, '2026-12-12', 20, 'EUR'))[0]).toMatchObject({ latestValueCents: 20_000 });
  });

  it('serves seeded categories and rules', async () => {
    const h = createHandlers(ctx());
    expect((await h['categories:list']()).length).toBeGreaterThan(10);
    expect((await h['rules:list']()).length).toBeGreaterThan(10);
    expect(await h['connections:list']()).toEqual([]);
  });
});

describe('window state', () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1040 };
  const external = { x: 1920, y: 0, width: 2560, height: 1400 };

  it('restores saved bounds that are on a connected display', () => {
    expect(initialBounds({ x: 2000, y: 50, width: 1500, height: 900, maximized: true }, [screen, external])).toEqual({ x: 2000, y: 50, width: 1500, height: 900, maximized: true });
  });

  it('falls back to centred defaults when the monitor is gone or nothing was saved', () => {
    expect(initialBounds({ x: 2000, y: 50, width: 1500, height: 900, maximized: false }, [screen])).toEqual({ width: 1360, height: 860, maximized: false });
    expect(initialBounds(undefined, [screen])).toEqual({ width: 1360, height: 860, maximized: false });
  });

  it('never opens larger than the screen or smaller than the minimum', () => {
    expect(initialBounds(undefined, [{ x: 0, y: 0, width: 1280, height: 720 }])).toEqual({ width: 1280, height: 720, maximized: false });
    expect(initialBounds({ x: 10, y: 10, width: 500, height: 300, maximized: false }, [screen])).toMatchObject({ width: 1024, height: 700 });
  });
});
