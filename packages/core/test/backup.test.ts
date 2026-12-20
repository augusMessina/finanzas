import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupDatabase, backupStatus } from '../src/db/backup.ts';
import { defaultMigrationsFolder, openDatabase } from '../src/db/client.ts';
import { inspectDatabaseFile } from '../src/db/import.ts';
import { accounts, connections, transactions } from '../src/db/schema.ts';
import { centsToDecimalComma, transactionsToCsv } from '../src/queries/csv.ts';
import type { TransactionRow } from '../src/queries/transactions.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'finanzas-backup-'));

describe('backups', () => {
  it('copies the live database (including uncommitted WAL pages) and records it', async () => {
    const d = dir();
    const db = openDatabase(join(d, 'finanzas.db'));
    db.insert(connections).values({ id: 'c', aspspName: 'CaixaBank', aspspCountry: 'ES', createdAt: '2026-10-01T00:00:00Z' }).run();
    db.insert(accounts).values({ id: 'a', connectionId: 'c' }).run();
    db.insert(transactions).values({ accountId: 'a', dedupeKey: 'k', status: 'BOOK', amountCents: -100, currency: 'EUR', date: '2026-11-01', raw: {} }).run();

    expect(backupStatus(db, new Date('2026-10-20T00:00:00Z'))).toEqual({ last: null, daysSince: 19, due: false });
    expect(backupStatus(db, new Date('2026-11-05T00:00:00Z'))).toMatchObject({ last: null, daysSince: 35, due: true });

    const dest = join(d, 'copia.db');
    const last = await backupDatabase(db, dest, defaultMigrationsFolder, new Date('2026-12-02T10:00:00Z'));
    expect(last).toMatchObject({ at: '2026-12-02T10:00:00.000Z', path: dest });
    expect(last.bytes).toBeGreaterThan(0);
    expect(inspectDatabaseFile(dest, defaultMigrationsFolder)).toMatchObject({ transactions: 1, accounts: 1 });

    expect(backupStatus(db, new Date('2026-12-20T00:00:00Z'))).toMatchObject({ daysSince: 17, due: false });
    expect(backupStatus(db, new Date('2027-01-02T00:00:00Z'))).toMatchObject({ daysSince: 30, due: true });
    db.$client.close();
  });

  it('does not nag an empty install', () => {
    const db = openDatabase(':memory:');
    expect(backupStatus(db)).toEqual({ last: null, daysSince: null, due: false });
  });
});

describe('CSV export', () => {
  const row = (over: Partial<TransactionRow>): TransactionRow => ({
    id: 1, accountId: 'a', accountName: 'CaixaBank', date: '2026-11-03', status: 'BOOK', amountCents: -123456, currency: 'EUR',
    description: 'MERCADONA', counterpartyName: null, categoryId: 1, categoryName: 'Supermercado', categoryColor: null, categoryIcon: null,
    categorySource: 'rule', isTransfer: false, transferSource: null, transferPairId: null, notes: null, ...over,
  });

  it('formats for Spanish spreadsheets', () => {
    const csv = transactionsToCsv([
      row({}),
      row({ id: 2, amountCents: 5, description: 'Bizum "cena"; pizza', counterpartyName: 'ANA;LOPEZ', categoryName: null, categoryId: null, status: 'PDNG', notes: 'línea 1\nlínea 2' }),
      row({ id: 3, amountCents: 2_500_000, description: 'TRASPASO', isTransfer: true }),
    ], { language: 'es', decimalComma: true });
    expect(csv.startsWith('﻿Fecha;Descripción;Contraparte;Categoría;Cuenta;Importe;Moneda;Estado;Transferencia;Nota\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe('03/11/2026;MERCADONA;;Supermercado;CaixaBank;-1234,56;EUR;Contabilizado;No;');
    expect(lines[2]).toBe('03/11/2026;"Bizum ""cena""; pizza";"ANA;LOPEZ";Sin categoría;CaixaBank;0,05;EUR;Pendiente;No;"línea 1\nlínea 2"');
    expect(lines[3]).toBe('03/11/2026;TRASPASO;;Transferencia;CaixaBank;25000,00;EUR;Contabilizado;Sí;');
  });

  it('formats for decimal-point spreadsheets in English', () => {
    const csv = transactionsToCsv([row({}), row({ id: 2, description: 'Coffee, large', isTransfer: true })], { language: 'en', decimalComma: false });
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Date,Description,Counterparty,Category,Account,Amount,Currency,Status,Transfer,Note');
    expect(lines[1]).toBe('2026-11-03,MERCADONA,,Supermercado,CaixaBank,-1234.56,EUR,Booked,No,');
    expect(lines[2]).toBe('2026-11-03,"Coffee, large",,Transfer,CaixaBank,-1234.56,EUR,Booked,Yes,');
  });

  it('neutralizes formula-looking bank text', () => {
    const csv = transactionsToCsv([row({ description: '=HYPERLINK("http://x")', counterpartyName: '+34 600' })], { language: 'es', decimalComma: true });
    expect(csv).toContain(`;"'=HYPERLINK(""http://x"")";'+34 600;`);
    // A comma file opened where ";" separates (or the other way round) splits in other places.
    expect(transactionsToCsv([row({ description: 'Invoice;=1+1' })], { language: 'en', decimalComma: false })).toContain("Invoice;'=1+1");
  });

  it('converts cents', () => {
    expect([0, 5, -5, 100, -123456].map(centsToDecimalComma)).toEqual(['0,00', '0,05', '-0,05', '1,00', '-1234,56']);
  });
});
