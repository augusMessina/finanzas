import type { RuleCountry, SeedLanguage } from '../src/categorize/seed.ts';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase, type Db } from '../src/db/client.ts';
import type { AccountDataApi } from '../src/enablebanking/client.ts';
import type { BalanceResource, EbTransaction, TransactionsQuery } from '../src/enablebanking/types.ts';

export function fixture<T = any>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8'));
}

/** Fresh in-memory DB. Unseeded by default so tests control categories and rules. */
export function memoryDb(opts: { seed?: boolean; seedLanguage?: SeedLanguage; seedCountry?: RuleCountry } = {}): Db {
  return openDatabase(':memory:', { seed: opts.seed ?? false, seedLanguage: opts.seedLanguage, seedCountry: opts.seedCountry });
}

let cachedKey: { privatePem: string; publicPem: string; pkcs1Pem: string } | undefined;
export function testKeys() {
  if (!cachedKey) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    cachedKey = {
      privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      pkcs1Pem: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
      publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    };
  }
  return cachedKey;
}

/** In-memory bank: set what each account returns, inspect what was asked. */
export class FakeBank implements AccountDataApi {
  transactions = new Map<string, EbTransaction[]>();
  balances = new Map<string, BalanceResource[]>();
  errors = new Map<string, Error>();
  calls: { uid: string; query?: TransactionsQuery; psu?: Record<string, string>; kind: string }[] = [];

  async getBalances(uid: string, psu?: Record<string, string>) {
    this.calls.push({ uid, psu, kind: 'balances' });
    const err = this.errors.get(uid);
    if (err) throw err;
    return this.balances.get(uid) ?? [];
  }

  async getAllTransactions(uid: string, query: TransactionsQuery, psu?: Record<string, string>) {
    this.calls.push({ uid, query, psu, kind: 'transactions' });
    const err = this.errors.get(uid);
    if (err) throw err;
    return structuredClone(this.transactions.get(uid) ?? []);
  }
}

export function tx(partial: Partial<EbTransaction> & { amount: string; date: string }): EbTransaction {
  const { amount, date, ...rest } = partial;
  return {
    transaction_amount: { currency: 'EUR', amount },
    credit_debit_indicator: amount.startsWith('-') ? 'DBIT' : 'CRDT',
    status: 'BOOK',
    booking_date: date,
    remittance_information: ['TEST'],
    ...rest,
  } as EbTransaction;
}
