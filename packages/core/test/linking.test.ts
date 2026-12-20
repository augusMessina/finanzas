import { describe, expect, it, vi } from 'vitest';
import { accounts, connections } from '../src/db/schema.ts';
import type { EnableBankingClient } from '../src/enablebanking/client.ts';
import { completeLink, isStrongHash, parseCallbackInput, startLink, type PendingLink } from '../src/linking.ts';
import { redact } from '../src/enablebanking/redact.ts';
import { fixture, memoryDb } from './helpers.ts';

const pending: PendingLink = {
  state: 'state-1',
  aspsp: { name: 'CaixaBank', country: 'ES' },
  psuType: 'personal',
  requiredPsuHeaders: ['Psu-Ip-Address'],
  validUntil: '2027-05-29T00:00:00Z',
  createdAt: '2026-11-30T00:00:00Z',
};

function fakeClient(sessions: unknown[]) {
  const queue = [...sessions];
  return {
    createSession: vi.fn(async () => queue.shift()),
    deleteSession: vi.fn(async () => {}),
  } as unknown as EnableBankingClient & { deleteSession: ReturnType<typeof vi.fn> };
}

describe('parseCallbackInput', () => {
  it('parses a full redirect URL', () => {
    expect(parseCallbackInput('https://finanzas.augustomessina.dev/callback?state=abc&code=xyz-123')).toEqual({
      code: 'xyz-123',
      state: 'abc',
      error: undefined,
      errorDescription: undefined,
    });
  });
  it('parses errors', () => {
    expect(parseCallbackInput('https://x/cb?error=access_denied&error_description=User+cancelled&state=s')).toMatchObject({
      error: 'access_denied',
      errorDescription: 'User cancelled',
    });
  });
  it('accepts a bare code', () => {
    expect(parseCallbackInput('  9f2c-aa  ')).toEqual({ code: '9f2c-aa' });
  });
});

describe('startLink', () => {
  it('requests consent just under the bank maximum', async () => {
    const client = {
      getAspsps: vi.fn(async () => [
        { name: 'CaixaBank', country: 'ES', maximum_consent_validity: 180 * 86400, required_psu_headers: ['Psu-Ip-Address'] },
      ]),
      startAuth: vi.fn(async () => ({ url: 'https://bank/login', authorization_id: 'a' })),
    } as unknown as EnableBankingClient;
    const now = new Date('2026-11-30T00:00:00Z');
    const { url, pending: p } = await startLink(client, {
      aspspName: 'caixabank',
      country: 'ES',
      redirectUrl: 'https://finanzas.augustomessina.dev/callback',
      now,
    });
    expect(url).toBe('https://bank/login');
    expect(p.validUntil).toBe('2027-05-28T23:00:00.000Z');
    expect(p.requiredPsuHeaders).toEqual(['Psu-Ip-Address']);
    const body = (client.startAuth as any).mock.calls[0][0];
    expect(body).toMatchObject({
      aspsp: { name: 'CaixaBank', country: 'ES' },
      access: { valid_until: p.validUntil, balances: true, transactions: true },
      psu_type: 'personal',
      state: p.state,
    });
  });

  it('suggests similar names when the bank is not found', async () => {
    const client = { getAspsps: vi.fn(async () => [{ name: 'Openbank', country: 'ES' }]) } as unknown as EnableBankingClient;
    await expect(startLink(client, { aspspName: 'open', country: 'ES', redirectUrl: 'x' })).rejects.toThrow(/Openbank/);
  });
});

describe('completeLink', () => {
  it('creates the connection and accounts', async () => {
    const db = memoryDb();
    const res = await completeLink(db, fakeClient([fixture('session.json')]), pending, { code: 'c', state: 'state-1' });
    expect(res.reconnected).toBe(false);
    expect(res.connection).toMatchObject({
      aspspName: 'CaixaBank',
      sessionId: '5f1d6c1e-0000-4000-8000-000000000001',
      status: 'active',
      validUntil: '2027-05-29T10:00:00.000000+00:00',
      requiredPsuHeaders: ['Psu-Ip-Address'],
    });
    expect(res.accounts).toHaveLength(1);
    expect(res.accounts[0]).toMatchObject({
      uid: 'acc-uid-1',
      iban: 'ES1221000000000000000001',
      name: 'Cuenta Nómina',
      identificationHashes: ['hash-caixa-main', 'hash-caixa-main-alt'],
      needsFullHistory: true,
    });
  });

  it('reconnecting keeps the same account (new uid) and closes the old session', async () => {
    const db = memoryDb();
    const s1 = fixture('session.json');
    const s2 = {
      ...fixture('session.json'),
      session_id: 'new-session',
      accounts: [{ ...s1.accounts[0], uid: 'acc-uid-2', identification_hash: 'hash-caixa-main', identification_hashes: ['hash-caixa-main'] }],
    };
    const client = fakeClient([s1, s2]);
    const first = await completeLink(db, client, pending, { code: 'c1' });
    db.update(accounts).set({ needsFullHistory: false, displayName: 'Nómina' }).run();
    db.update(connections).set({ status: 'expired' }).run();

    const second = await completeLink(db, client, pending, { code: 'c2' });
    expect(second.reconnected).toBe(true);
    expect(second.connection.id).toBe(first.connection.id);
    expect(second.connection.status).toBe('active');
    expect(second.accounts[0]!.id).toBe(first.accounts[0]!.id);
    expect(second.accounts[0]).toMatchObject({ uid: 'acc-uid-2', displayName: 'Nómina', needsFullHistory: true });
    expect(db.select().from(accounts).all()).toHaveLength(1);
    expect(client.deleteSession).toHaveBeenCalledWith('5f1d6c1e-0000-4000-8000-000000000001');
  });

  it('matches by IBAN when the hash changed', async () => {
    const db = memoryDb();
    const s1 = fixture('session.json');
    const s2 = { ...s1, session_id: 's2', accounts: [{ ...s1.accounts[0], uid: 'u2', identification_hash: 'other', identification_hashes: [] }] };
    const client = fakeClient([s1, s2]);
    await completeLink(db, client, pending, { code: 'a' });
    await completeLink(db, client, pending, { code: 'b' });
    const all = db.select().from(accounts).all();
    expect(all).toHaveLength(1);
    expect(all[0]!.identificationHashes).toEqual(['other']);
  });

  it('rejects a state mismatch and bank errors', async () => {
    const db = memoryDb();
    await expect(completeLink(db, fakeClient([]), pending, { code: 'c', state: 'other' })).rejects.toThrow(/State mismatch/);
    await expect(completeLink(db, fakeClient([]), pending, { error: 'access_denied' })).rejects.toThrow(/access_denied/);
    await expect(completeLink(db, fakeClient([]), pending, {})).rejects.toThrow(/No authorization code/);
  });
});

// Real Enable Banking hash formats (field spec + digest; digests are fake).
const b64 = (spec: unknown) => Buffer.from(JSON.stringify(spec)).toString('base64');
const NAME_HASH = `${b64([['aspsp_name'], ['aspsp_country'], ['account', 'name']])}.sameForBothAccounts=`;
const ibanHash = (d: string) => `${b64([['account', 'account_id', 'iban']])}.${d}`;
const resourceHash = (d: string) => `${b64([['aspsp_name'], ['aspsp_country'], ['account', 'resource_id']])}.${d}`;

describe('account matching with shared holder-name hashes (Openbank)', () => {
  const openbankPending: PendingLink = { ...pending, aspsp: { name: 'Openbank', country: 'ES' }, requiredPsuHeaders: [] };
  const acc = (uid: string, iban: string, d: string) => ({
    uid,
    identification_hash: ibanHash(d),
    identification_hashes: [ibanHash(d), resourceHash(d), NAME_HASH],
    account_id: { iban },
    name: 'ROMERO  LUCIA',
    currency: 'EUR',
  });
  const session = (id: string, accounts: unknown[]) => ({
    session_id: id,
    accounts,
    aspsp: { name: 'Openbank', country: 'ES' },
    psu_type: 'personal',
    access: { valid_until: '2027-05-30T00:00:00Z' },
  });

  it('keeps two accounts of the same holder separate', async () => {
    const db = memoryDb();
    const res = await completeLink(
      db,
      fakeClient([session('s1', [acc('u1', 'ES11 0073 0100 1100 0000 01', 'a'), acc('u2', 'ES22 0073 0100 2200 0000 02', 'b')])]),
      openbankPending,
      { code: 'c' },
    );
    expect(res.accounts.map((a) => [a.uid, a.iban])).toEqual([
      ['u1', 'ES11007301001100000001'],
      ['u2', 'ES22007301002200000002'],
    ]);
    expect(db.select().from(accounts).all()).toHaveLength(2);
  });

  it('reconnects each account to its own row, even in a different order', async () => {
    const db = memoryDb();
    const a1 = acc('u1', 'ES11007301001100000001', 'a');
    const a2 = acc('u2', 'ES22007301002200000002', 'b');
    const client = fakeClient([
      session('s1', [a1, a2]),
      session('s2', [{ ...a2, uid: 'u2-new' }, { ...a1, uid: 'u1-new' }]),
    ]);
    const first = await completeLink(db, client, openbankPending, { code: 'c1' });
    const second = await completeLink(db, client, openbankPending, { code: 'c2' });
    const idByIban = (rows: typeof first.accounts) => Object.fromEntries(rows.map((r) => [r.iban, r.id]));
    expect(idByIban(second.accounts)).toEqual(idByIban(first.accounts));
    expect(Object.fromEntries(second.accounts.map((r) => [r.iban, r.uid]))).toEqual({
      ES11007301001100000001: 'u1-new',
      ES22007301002200000002: 'u2-new',
    });
  });

  it('never matches on a name-only hash, and never across different IBANs', async () => {
    const db = memoryDb();
    const client = fakeClient([
      session('s1', [acc('u1', 'ES11007301001100000001', 'a')]),
      session('s2', [{ uid: 'u3', identification_hashes: [NAME_HASH], name: 'ROMERO  LUCIA' }]),
      session('s3', [acc('u4', 'ES99007301005900000009', 'a')]), // same strong hash, different IBAN
    ]);
    await completeLink(db, client, openbankPending, { code: 'c1' });
    await completeLink(db, client, openbankPending, { code: 'c2' });
    await completeLink(db, client, openbankPending, { code: 'c3' });
    expect(db.select().from(accounts).all()).toHaveLength(3);
  });

  it('classifies hash strength from the field spec', () => {
    expect(isStrongHash(NAME_HASH)).toBe(false);
    expect(isStrongHash(ibanHash('x'))).toBe(true);
    expect(isStrongHash(resourceHash('x'))).toBe(true);
    expect(isStrongHash('plain-opaque-hash')).toBe(true);
    expect(isStrongHash('!!!.x')).toBe(true);
  });
});

describe('redact', () => {
  it('replaces IBANs, ids and party names deterministically, keeps merchant text', () => {
    const page = fixture('transactions-page1.json');
    const out = redact(page) as any;
    const json = JSON.stringify(out);
    expect(json).not.toContain('ES91 2100 0418 4502 0005 1332');
    expect(json).not.toContain('ACME SOFTWARE SL');
    expect(json).not.toContain('20261125-0001');
    expect(out.transactions[0].remittance_information).toEqual(page.transactions[0].remittance_information);
    expect(out.transactions[0].transaction_amount).toEqual(page.transactions[0].transaction_amount);
    expect(redact(page)).toEqual(out);
    expect(out.transactions[1].debtor_account.iban).toMatch(/^ES00\d{20}$/);
  });
});
