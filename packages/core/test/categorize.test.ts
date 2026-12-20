import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { categorize, compileRule, merchantKey, suggestRule, validateRule, type Categorizable } from '../src/categorize/rules.ts';
import { DEFAULT_CATEGORIES, DEFAULT_RULES, defaultCategories, ensureSeeded, renameDefaultCategories, rulesFor, SEED_LANGUAGES } from '../src/categorize/seed.ts';
import {
  applyRules,
  categorizeAlways,
  createCategory,
  createRule,
  deleteCategory,
  listCategories,
  listRules,
  loadCompiledRules,
  previewRule,
  reorderRules,
  setTransactionCategory,
  suggestRuleForTransaction,
  updateRule,
} from '../src/categorize/service.ts';
import type { Db } from '../src/db/client.ts';
import { accounts, categories, connections, rules, settings, transactions } from '../src/db/schema.ts';
import { normalizeText } from '../src/sync/normalize.ts';
import { memoryDb } from './helpers.ts';

const t = (desc: string, amount = -1000, counterparty: string | null = null, mcc: string | null = null): Categorizable => ({
  normalizedDescription: normalizeText(desc),
  counterpartyName: counterparty,
  mcc,
  amountCents: amount,
});

describe('compileRule', () => {
  it('contains is accent- and case-insensitive', () => {
    const test = compileRule({ field: 'description', matchType: 'contains', pattern: 'Panadería' });
    expect(test(t('COMPRA PANADERIA LOLA'))).toBe(true);
    expect(test(t('carniceria'))).toBe(false);
  });
  it('equals, regex, mcc and counterparty fields', () => {
    expect(compileRule({ field: 'description', matchType: 'equals', pattern: 'SI' })(t('si'))).toBe(true);
    expect(compileRule({ field: 'description', matchType: 'equals', pattern: 'si' })(t('si señor'))).toBe(false);
    expect(compileRule({ field: 'description', matchType: 'regex', pattern: '^bk \\d+' })(t('BK 12345 CENTRO'))).toBe(true);
    expect(compileRule({ field: 'mcc', matchType: 'equals', pattern: '5411' })(t('x', -1, null, '5411'))).toBe(true);
    expect(compileRule({ field: 'counterparty', matchType: 'contains', pattern: 'agencia' })(t('x', -1, 'AGENCIA EJEMPLO'))).toBe(true);
    expect(compileRule({ field: 'counterparty', matchType: 'contains', pattern: 'agencia' })(t('agencia', -1, null))).toBe(false);
    expect(compileRule({ field: 'any', matchType: 'contains', pattern: 'agencia' })(t('x', -1, 'Agencia'))).toBe(true);
  });
  it('respects direction', () => {
    const inOnly = compileRule({ field: 'description', matchType: 'contains', pattern: 'nomina', direction: 'in' });
    expect(inOnly(t('nomina', 200000))).toBe(true);
    expect(inOnly(t('nomina', -200000))).toBe(false);
  });
  it('validates', () => {
    expect(() => validateRule({ field: 'description', matchType: 'regex', pattern: '(' })).toThrow(/regular/);
    expect(() => validateRule({ field: 'description', matchType: 'contains', pattern: '  ' })).toThrow(/errors.rules.emptyPattern/);
    expect(() => validateRule({ field: 'nope' as any, matchType: 'contains', pattern: 'x' })).toThrow();
  });
  it('first matching rule wins', () => {
    const rules = [
      { id: 1, categoryId: 10, test: compileRule({ field: 'description', matchType: 'contains', pattern: 'amazon prime' }) },
      { id: 2, categoryId: 20, test: compileRule({ field: 'description', matchType: 'contains', pattern: 'amazon' }) },
    ];
    expect(categorize(t('AMAZON PRIME FR'), rules)?.categoryId).toBe(10);
    expect(categorize(t('AMAZON.ES'), rules)?.categoryId).toBe(20);
    expect(categorize(t('otra cosa'), rules)).toBeUndefined();
  });
});

describe('merchantKey / suggestRule', () => {
  it.each([
    ['grupo supahorroma', 'grupo supahorroma'],
    ['alq.mes ab123 12345678 calle mayor', 'alq.mes'],
    ['steamgames.com 42', 'steamgames.com'],
    ['compra tarj. 5540xxxxxxxx1234 mercadona plaza', 'mercadona plaza'],
    ['iberdrola electricidad 0123456789 madrid', 'iberdrola electricidad'],
    ['bk 12345 centro', 'bk'],
    ['6323 madrid, c.c', ''],
  ])('%s → %s', (input, expected) => {
    expect(merchantKey(input)).toBe(expected);
  });

  it('matches a very short counterparty exactly', () => {
    expect(suggestRule({ normalizedDescription: 'x', counterpartyName: 'A' })).toEqual({ field: 'counterparty', matchType: 'equals', pattern: 'a' });
  });

  it('takes no time on a very long card number', () => {
    const start = performance.now();
    merchantKey(`compra tarj. ${'x'.repeat(5000)}`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('prefers the counterparty, then the merchant, then the exact text', () => {
    expect(suggestRule({ normalizedDescription: 'factura digi', counterpartyName: 'DIGI SPAIN TELECOM SA' })).toEqual({
      field: 'counterparty',
      matchType: 'contains',
      pattern: 'digi spain telecom sa',
    });
    expect(suggestRule({ normalizedDescription: 'comercial lopez', counterpartyName: null })).toEqual({
      field: 'description',
      matchType: 'contains',
      pattern: 'comercial lopez',
    });
    expect(suggestRule({ normalizedDescription: 'bk 12345 centro', counterpartyName: null })).toEqual({
      field: 'description',
      matchType: 'equals',
      pattern: 'bk 12345 centro',
    });
  });
});

describe('seed rules', () => {
  const compiled = DEFAULT_RULES.map((r, i) => ({ id: i, categoryId: i, test: compileRule(r) }));
  const categoryOf = (desc: string, amount = -1000, counterparty: string | null = null) => {
    const hit = categorize(t(desc, amount, counterparty), compiled);
    const key = hit ? DEFAULT_RULES[hit.id]!.category : null;
    return key && DEFAULT_CATEGORIES.find((c) => c.key === key)!.names.es;
  };

  it('every rule references an existing category and compiles', () => {
    const names = new Set(DEFAULT_CATEGORIES.map((c) => c.key));
    for (const r of DEFAULT_RULES) expect(names.has(r.category), r.category).toBe(true);
  });

  // Real-world descriptions as Spanish banks send them (card merchants truncated to 17 chars).
  it.each([
    ['GRUPO SUPAHORROMA', -4500, null, 'Supermercado'],
    ['MERCADONA CENTRO', -2000, null, 'Supermercado'],
    ['T70 ALCAMPO CENTRO', -2000, null, 'Supermercado'],
    ['DIA 12345', -900, null, 'Supermercado'],
    ['ALQ.MES AB123 12345678 CALLE MAYOR', -90000, 'ALQUILERES EJEMPLO, S.L.', 'Vivienda/Alquiler'],
    ['SENAL RESERVA', -100000, 'ALQUILERES EJEMPLO, S.L.', 'Vivienda/Alquiler'],
    ['IBERDROLA ELECTRICIDAD 0123456789', -6000, 'IBERDROLA CLIENTES,SA', 'Suministros'],
    ['FACTURA DIGI', -2000, 'DIGI SPAIN TELECOM SA', 'Suministros'],
    ['NOMINA (TRF)', 200000, 'ACME S.L.', 'Nómina'],
    ['ABONO N�MINA ENERO 2025', 150000, 'ACME SL', 'Nómina'],
    ['AUTOPISTA AP-7', -500, null, 'Transporte'],
    ['TELPARK', -300, null, 'Transporte'],
    ['ES BP ESTACION 12', -5000, null, 'Transporte'],
    ['APP CRTM', -2000, null, 'Transporte'],
    ['UBER * EATS PEN', -1500, null, 'Restaurantes'],
    ['UBER *TRIP', -1500, null, 'Transporte'],
    ['BK 12345 CENTRO', -1200, null, 'Restaurantes'],
    ['MCDONALD CENTRO', -900, null, 'Restaurantes'],
    ['OPENAI *CHATGPT S', -2000, null, 'Suscripciones'],
    ['AMAZON PRIME', -499, null, 'Suscripciones'],
    ['WWW.AMAZON.ES', -2999, null, 'Compras'],
    ['AMZN MKTP ES', -2999, null, 'Compras'],
    ['DEVOLUCION COMPRA', 2999, null, 'Compras'],
    ['STEAMGAMES.COM 42', -1999, null, 'Ocio'],
    ['WWW CINESA ES', -1800, null, 'Ocio'],
    ['FCIA. LOPEZ GARCI', -800, null, 'Salud'],
    ['TRANSAVIA', -12000, null, 'Viajes'],
    ['AEROP. TERMINAL 1', -1200, null, 'Viajes'],
    ['REINT.CAJERO', -5000, null, 'Efectivo'],
    ['ANUL.REINTEGRO', 4000, null, 'Efectivo'],
    ['AEAT APL:DECLARACION I.R.P.F', 30000, 'DEVOLUCIONES TRIBUTARIAS, AGENCIA ESTATAL', 'Impuestos'],
    ['LIQUIDACION DINERARIA DE PREMIOS', 2500, null, 'Intereses'],
    ['Bizum de Lucia', -1000, 'JUAN;GARCIA;LOPEZ', 'Bizum'],
    ['cena', 1000, 'MARIA;PEREZ', 'Bizum'],
  ] as const)('%s → %s', (desc, amount, cp, expected) => {
    expect(categoryOf(desc, amount, cp)).toBe(expected);
  });

  it.each([
    ['TRANSFERENCIA DE ROMERO LUCIA, CONCEPTO AHORROS', 10000, 'ROMERO LUCIA'],
    ['COMERCIAL LOPEZ', -1000, null],
    ['BARCELONA SHOP', -1000, null],
    ['NOMINA', -100, null], // salary keyword on an outflow isn't income
  ] as const)('does not categorize %s', (desc, amount, cp) => {
    expect(categoryOf(desc, amount, cp)).toBeNull();
  });
});

function seedTx(db: Db, desc: string, amount: number, extra: Partial<typeof transactions.$inferInsert> = {}) {
  return db
    .insert(transactions)
    .values({
      accountId: 'acc',
      dedupeKey: `k${Math.random()}`,
      status: 'BOOK',
      amountCents: amount,
      currency: 'EUR',
      date: '2026-11-15',
      description: desc,
      normalizedDescription: normalizeText(desc),
      raw: {},
      ...extra,
    })
    .returning()
    .get();
}

function seededDb() {
  const db = memoryDb();
  ensureSeeded(db, 'es', 'ES');
  db.insert(connections).values({ id: 'c', aspspName: 'CaixaBank', aspspCountry: 'ES' }).run();
  db.insert(accounts).values({ id: 'acc', connectionId: 'c', name: 'Cuenta' }).run();
  return db;
}

const catId = (db: Db, name: string) => db.select().from(categories).where(eq(categories.name, name)).get()!.id;
const txById = (db: Db, id: number) => db.select().from(transactions).where(eq(transactions.id, id)).get()!;

describe('categorization service', () => {
  it('seeds once and is idempotent', () => {
    const db = seededDb();
    const n = listCategories(db).length;
    ensureSeeded(db);
    expect(listCategories(db)).toHaveLength(n);
    expect(n).toBe(DEFAULT_CATEGORIES.length);
    expect(db.select().from(rules).all()).toHaveLength(DEFAULT_RULES.length);
  });

  it('names the default categories in the first-run language and keeps their seed key', () => {
    const db = memoryDb();
    ensureSeeded(db, 'fr', 'FR');
    ensureSeeded(db, 'en', 'GB');
    const list = listCategories(db);
    expect(list.map((c) => c.name)).toContain('Courses');
    expect(list.find((c) => c.seedKey === 'salary')).toMatchObject({ name: 'Salaire', kind: 'income' });
    // Bizum only exists in Spain: no category and none of its rules.
    expect(list.some((c) => c.seedKey === 'bizum')).toBe(false);
    expect(db.select().from(rules).all()).toHaveLength(rulesFor('FR').length);
    expect(rulesFor('FR').some((r) => r.category === 'bizum')).toBe(false);
  });

  it('every default category has a name in every language', () => {
    for (const c of DEFAULT_CATEGORIES) for (const l of SEED_LANGUAGES) expect(c.names[l], `${c.key}.${l}`).toBeTruthy();
    for (const l of SEED_LANGUAGES) expect(new Set(defaultCategories(l).map((c) => c.names[l])).size).toBe(defaultCategories(l).length);
  });

  it('moves v1 categories to the design palette unless the user changed them', () => {
    const db = seededDb();
    db.update(categories).set({ color: '#16a34a', icon: 'shopping-cart' }).where(eq(categories.name, 'Supermercado')).run();
    db.update(categories).set({ color: '#ea580c', icon: 'utensils' }).where(eq(categories.name, 'Restaurantes')).run();
    db.update(categories).set({ color: '#123456', icon: 'plane' }).where(eq(categories.name, 'Viajes')).run();
    db.update(settings).set({ value: 1 }).where(eq(settings.key, 'seed_version')).run();
    ensureSeeded(db);
    const byName = new Map(listCategories(db).map((c) => [c.name, c]));
    expect(byName.get('Supermercado')).toMatchObject({ color: '#F5A524', icon: 'shopping-cart' });
    expect(byName.get('Restaurantes')).toMatchObject({ color: '#F472B6', icon: 'utensils' });
    expect(byName.get('Viajes')).toMatchObject({ color: '#123456', icon: 'plane' });
  });

  it('applies rules but never overrides manual categories', () => {
    const db = seededDb();
    const a = seedTx(db, 'MERCADONA CENTRO', -2000);
    const b = seedTx(db, 'MERCADONA CENTRO', -3000);
    setTransactionCategory(db, b.id, catId(db, 'Restaurantes'));
    expect(applyRules(db, { scope: 'all' })).toBe(1);
    expect(txById(db, a.id)).toMatchObject({ categoryId: catId(db, 'Supermercado'), categorySource: 'rule' });
    expect(txById(db, b.id)).toMatchObject({ categoryId: catId(db, 'Restaurantes'), categorySource: 'manual' });
    expect(applyRules(db, { scope: 'all' })).toBe(0);
  });

  it('"uncategorized" scope leaves already-categorized rows alone', () => {
    const db = seededDb();
    const a = seedTx(db, 'MERCADONA', -2000, { categoryId: catId(db, 'Ocio'), categorySource: 'rule' });
    applyRules(db, { scope: 'uncategorized' });
    expect(txById(db, a.id).categoryId).toBe(catId(db, 'Ocio'));
    applyRules(db, { scope: 'all' });
    expect(txById(db, a.id).categoryId).toBe(catId(db, 'Supermercado'));
  });

  it('clearing a manual category hands it back to the rules', () => {
    const db = seededDb();
    const a = seedTx(db, 'MERCADONA', -2000);
    setTransactionCategory(db, a.id, catId(db, 'Ocio'));
    setTransactionCategory(db, a.id, null);
    expect(txById(db, a.id)).toMatchObject({ categoryId: catId(db, 'Supermercado'), categorySource: 'rule' });
  });

  it('"always categorize like this" creates a top rule and recategorizes history', () => {
    const db = seededDb();
    const a = seedTx(db, 'COMERCIAL LOPEZ', -1000);
    const b = seedTx(db, 'COMERCIAL LOPEZ', -1500, { date: '2026-01-02' });
    const c = seedTx(db, 'COMERCIAL LOPEZ', -900, { categoryId: catId(db, 'Ocio'), categorySource: 'manual' });
    applyRules(db, { scope: 'all' });
    expect(txById(db, b.id).categoryId).toBeNull();

    expect(suggestRuleForTransaction(db, a.id)).toEqual({ field: 'description', matchType: 'contains', pattern: 'comercial lopez' });
    const { rule, affected } = categorizeAlways(db, a.id, catId(db, 'Restaurantes'));
    expect(affected).toBe(1);
    expect(txById(db, a.id)).toMatchObject({ categoryId: catId(db, 'Restaurantes'), categorySource: 'manual' });
    expect(txById(db, b.id)).toMatchObject({ categoryId: catId(db, 'Restaurantes'), categorySource: 'rule' });
    expect(txById(db, c.id).categoryId).toBe(catId(db, 'Ocio'));
    expect(listRules(db)[0]!.id).toBe(rule.id);
  });

  it('previews a rule before creating it', () => {
    const db = seededDb();
    seedTx(db, 'COMERCIAL LOPEZ', -1000, { date: '2026-11-01' });
    seedTx(db, 'COMERCIAL LOPEZ', -2000, { date: '2026-11-05' });
    seedTx(db, 'COMERCIAL LOPEZ', -3000, { categoryId: catId(db, 'Ocio'), categorySource: 'manual' });
    seedTx(db, 'OTRA', -3000);
    const spec = { field: 'description', matchType: 'contains', pattern: 'comercial lopez' } as const;
    const p = previewRule(db, spec, catId(db, 'Restaurantes'));
    expect(p).toMatchObject({ matches: 2, wouldChange: 2 });
    expect(p.sample.map((s) => s.amountCents)).toEqual([-2000, -1000]);
  });

  it('user rules beat seeded ones', () => {
    const db = seededDb();
    const a = seedTx(db, 'AMAZON.ES', -1000);
    createRule(db, { field: 'description', matchType: 'contains', pattern: 'amazon', categoryId: catId(db, 'Ocio') });
    applyRules(db, { scope: 'all' });
    expect(txById(db, a.id).categoryId).toBe(catId(db, 'Ocio'));
  });

  it('reorders, updates, disables, counts matches and skips broken rules', () => {
    const db = seededDb();
    seedTx(db, 'AMAZON.ES', -1000);
    seedTx(db, 'AMAZON.ES', -2000);
    const r1 = createRule(db, { field: 'description', matchType: 'contains', pattern: 'amazon', categoryId: catId(db, 'Ocio') });
    const r2 = createRule(db, { field: 'description', matchType: 'contains', pattern: 'amazon.es', categoryId: catId(db, 'Salud') });
    expect(listRules(db).slice(0, 2).map((r) => [r.id, r.matchCount])).toEqual([[r2.id, 2], [r1.id, 0]]);

    reorderRules(db, [r1.id, r2.id]);
    expect(listRules(db).slice(0, 2).map((r) => [r.id, r.matchCount])).toEqual([[r1.id, 2], [r2.id, 0]]);

    updateRule(db, r1.id, { enabled: false });
    expect(listRules(db).find((r) => r.id === r2.id)!.matchCount).toBe(2);

    expect(() => updateRule(db, r2.id, { matchType: 'regex', pattern: '(' })).toThrow();
    db.update(rules).set({ matchType: 'regex', pattern: '(' }).where(eq(rules.id, r2.id)).run();
    expect(() => loadCompiledRules(db)).not.toThrow();
  });

  it('a reversal with an unreadable date does not stop the others', () => {
    const db = seededDb();
    seedTx(db, 'ANUL.REINTEGRO', 500, { date: 'x' });
    expect(() => applyRules(db, { scope: 'all' })).not.toThrow();
  });

  it('only gives out plain colours', () => {
    const db = seededDb();
    db.$client.exec(`update categories set color = 'url(https://x.example)'`);
    expect(new Set(listCategories(db).map((c) => c.color))).toEqual(new Set([null]));
  });

  it('a reversal ("ANUL.REINTEGRO") takes the category of the charge it cancels', () => {
    const db = seededDb();
    const charge1 = seedTx(db, 'MERCADONA CENTRO', -2500, { date: '2025-03-10' });
    const charge2 = seedTx(db, 'MERCADONA CENTRO', -2500, { date: '2025-03-10' });
    const rev = seedTx(db, 'ANUL.REINTEGRO', 2500, { date: '2025-03-10' });
    const cashRev = seedTx(db, 'ANUL.REINT.CAJERO', 6000, { date: '2025-02-10' });
    seedTx(db, 'REINT.CAJERO', -6000, { date: '2025-02-10' });
    const orphan = seedTx(db, 'ANUL.REINTEGRO', 777, { date: '2025-06-01' });
    applyRules(db, { scope: 'all' });
    expect(txById(db, charge1.id).categoryId).toBe(catId(db, 'Supermercado'));
    expect(txById(db, rev.id)).toMatchObject({ categoryId: catId(db, 'Supermercado'), categorySource: 'rule' });
    expect(txById(db, cashRev.id).categoryId).toBe(catId(db, 'Efectivo'));
    expect(txById(db, orphan.id).categoryId).toBe(catId(db, 'Efectivo')); // no matching charge: rules decide

    // Recategorizing the charge by hand moves the reversal along with it.
    setTransactionCategory(db, charge1.id, catId(db, 'Restaurantes'));
    setTransactionCategory(db, charge2.id, catId(db, 'Restaurantes'));
    expect(txById(db, rev.id).categoryId).toBe(catId(db, 'Restaurantes'));
    expect(applyRules(db, { scope: 'all' })).toBe(0); // stable
  });

  it('deleting a category uncategorizes its transactions and re-runs rules', () => {
    const db = seededDb();
    const custom = createCategory(db, { name: 'Mascota' });
    const a = seedTx(db, 'MERCADONA', -1000, { categoryId: custom.id, categorySource: 'manual' });
    const b = seedTx(db, 'TIENDA PERROS', -1000, { categoryId: custom.id, categorySource: 'manual' });
    deleteCategory(db, custom.id);
    expect(txById(db, a.id)).toMatchObject({ categoryId: catId(db, 'Supermercado'), categorySource: 'rule' });
    expect(txById(db, b.id)).toMatchObject({ categoryId: null, categorySource: null });
  });
});

describe('renameDefaultCategories', () => {
  const names = (db: Db) => db.select({ name: categories.name }).from(categories).all().map((c) => c.name);

  it('follows a language chosen before there is any history, keeping renamed ones', () => {
    const db = seededDb();
    db.update(categories).set({ name: 'Mi súper' }).where(eq(categories.seedKey, 'groceries')).run();
    expect(renameDefaultCategories(db, 'es', 'en')).toBeGreaterThan(0);
    expect(names(db)).toEqual(expect.arrayContaining(['Mi súper', 'Housing/Rent', 'Salary', 'Bizum']));
    expect(names(db)).not.toContain('Nómina');
  });

  it('leaves names alone once there are transactions', () => {
    const db = seededDb();
    seedTx(db, 'MERCADONA', -1200);
    expect(renameDefaultCategories(db, 'es', 'fr')).toBe(0);
    expect(names(db)).toContain('Nómina');
  });
});
