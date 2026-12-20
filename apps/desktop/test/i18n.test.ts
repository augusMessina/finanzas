import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { coded } from '@finanzas/core/coded';
import { afterAll, describe, expect, it } from 'vitest';
import { i18n, localize, resources, setLanguage } from '../src/shared/i18n/i18n.ts';
import { formatLocale, LANGUAGES, resolveLanguage } from '../src/shared/i18n/languages.ts';
import * as f from '../src/renderer/src/lib/format.ts';

describe('resolveLanguage', () => {
  it('follows the first OS language the app has, else English', () => {
    expect(resolveLanguage('system', ['fr-BE', 'en-US'])).toBe('fr');
    expect(resolveLanguage('system', ['de-DE', 'es_ES.UTF-8', 'en'])).toBe('es');
    expect(resolveLanguage('system', ['de-DE', 'ja'])).toBe('en');
    expect(resolveLanguage('system', [])).toBe('en');
    expect(resolveLanguage(undefined, ['fr'])).toBe('fr');
  });
  it('an explicit choice wins over the OS', () => {
    expect(resolveLanguage('es', ['fr-FR'])).toBe('es');
  });
});

describe('formatLocale', () => {
  it('uses the OS region when it speaks the language', () => {
    expect(formatLocale('fr', ['fr-BE', 'fr-FR'])).toBe('fr-BE');
    expect(formatLocale('es', ['en-US', 'es-MX'])).toBe('es-MX');
    expect(formatLocale('en', ['en_GB.UTF-8'])).toBe('en-GB');
  });
  it("falls back to the language's euro region", () => {
    expect(formatLocale('en', ['es-ES'])).toBe('en-IE');
    expect(formatLocale('fr', [])).toBe('fr-FR');
    expect(formatLocale('es', ['es', 'C', 'POSIX'])).toBe('es-ES');
  });
});

/** "a.b.c" paths of every string in a resource. */
function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const placeholders = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  const en = resources.en.translation;
  it.each(LANGUAGES.filter((l) => l !== 'en'))('%s has exactly the keys of en', (l) => {
    expect(keys(resources[l].translation).sort()).toEqual(keys(en).sort());
  });
  it.each(LANGUAGES)('%s has no empty strings and keeps the {{placeholders}}', (l) => {
    const get = (o: object, path: string) => path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as string;
    for (const k of keys(en)) {
      const s = get(resources[l].translation, k);
      expect(s, k).toBeTypeOf('string');
      expect(s.trim(), k).not.toBe('');
      expect(placeholders(s), k).toEqual(placeholders(get(en, k)));
    }
  });
});

describe('format', () => {
  afterAll(() => {
    f.setFormatLocale('es-ES');
    return setLanguage('en');
  });

  it('Spanish: the design format', () => {
    f.setFormatLocale('es-ES');
    expect(f.money(168000)).toBe('1.680,00\u00a0€');
    expect(f.money(-840)).toBe('−8,40 €');
    expect(f.moneyParts(3085042)).toEqual(['30.850', ',42 €']);
    expect(f.date('2026-11-17')).toBe('17 nov 2026');
    expect(f.monthLabel('2026-09')).toBe('Septiembre 2026');
    expect(f.monthShort('2026-09')).toBe('sep');
    expect(f.percent(0.42)).toBe('42%');
  });

  it('English (Ireland): euro before the amount, minus before the symbol', () => {
    f.setFormatLocale('en-IE');
    expect(f.money(168000)).toBe('€1,680.00');
    expect(f.money(-840)).toBe('−€8.40');
    expect(f.moneyParts(-3085042)).toEqual(['−€30,850', '.42']);
    expect(f.date('2026-11-17')).toBe('17 Nov 2026');
    expect(f.monthLabel('2026-09')).toBe('September 2026');
    expect(f.percent(-0.2)).toBe('−20%');
    expect(f.integer(1234)).toBe('1,234');
    expect(f.moneyShort(4000)).toBe('€40');
    expect(f.moneyShort(4050)).toBe('€40.50');
    expect(f.dateRange('2026-11-01', '2026-11-30')).toBe('1–30 Nov 2026');
  });

  it('French: spaces as group separator, capitalised month label', () => {
    f.setFormatLocale('fr-FR');
    expect(f.moneyParts(3085042)).toEqual(['30 850', ',42 €']);
    expect(f.monthLabel('2026-12')).toBe('Décembre 2026');
    expect(f.date('2026-12-17')).toBe('17 déc. 2026');
    expect(f.percent(0.42)).toBe('42 %');
  });

  it('relative words come from the translations', async () => {
    await setLanguage('fr');
    expect(f.ago(null)).toBe('jamais');
    expect(f.ago(new Date().toISOString())).toBe(i18n.t('format.justNow'));
    expect(f.dayTime(new Date().toISOString())).toMatch(/^Aujourd’hui \d/);
  });
});

describe('amount input', () => {
  afterAll(() => f.setFormatLocale('es-ES'));
  it('reads the locale format, and the other decimal mark before 1–2 final digits', () => {
    f.setFormatLocale('es-ES');
    expect(f.parseAmount('1.234,5')).toBe(123450);
    expect(f.parseAmount('12.5')).toBe(1250);
    expect(f.parseAmount('1.234')).toBe(123400);
    expect(f.parseAmount('40 €')).toBe(4000);
    expect(f.parseAmount('-3')).toBeUndefined();
    expect(f.parseAmount('-3', { allowNegative: true })).toBe(-300);
    expect(f.parseAmount('')).toBeUndefined();
    expect(f.amountInput(1250)).toBe('12,5');
    f.setFormatLocale('en-IE');
    expect(f.parseAmount('1,234.5')).toBe(123450);
    expect(f.parseAmount('12,50')).toBe(1250);
    expect(f.amountInput(123450)).toBe('1234.5');
    f.setFormatLocale('fr-FR');
    expect(f.parseAmount('1 234,5')).toBe(123450);
  });
});

describe('units and prices', () => {
  afterAll(() => f.setFormatLocale('es-ES'));
  it('reads any number of decimals, in either notation', () => {
    f.setFormatLocale('es-ES');
    expect(f.parseDecimal('12,345678')).toBe(12.345678);
    expect(f.parseDecimal('12.3456')).toBe(12.3456);
    expect(f.parseDecimal('0.123')).toBe(0.123);
    expect(f.parseDecimal('1.234')).toBe(1234);
    expect(f.parseDecimal('1.234,5')).toBe(1234.5);
    expect(f.parseDecimal('62,33 €')).toBe(62.33);
    for (const bad of ['', '-1', 'abc', '1e5', ',', '1,2,3']) expect(f.parseDecimal(bad), bad).toBeUndefined();
    expect(f.unitPrice(1.5314)).toBe('1,5314\u00a0€');
    expect(f.unitPrice(174.08, 'USD')).toBe('174,08\u00a0US$');
    f.setFormatLocale('en-IE');
    expect(f.parseDecimal('12.345')).toBe(12.345);
    expect(f.parseDecimal('1,234.5')).toBe(1234.5);
  });
});

describe('localize', () => {
  afterAll(() => setLanguage('en'));
  it('translates coded messages with their params and counts, and passes plain text through', async () => {
    await setLanguage('es', 'es-ES');
    expect(localize(coded('syncMsg.unreadableSkipped', { count: 12345 }))).toBe('12.345 movimientos ilegibles omitidos');
    expect(localize(coded('errors.rules.badRegex', { detail: 'x' }))).toBe('Expresión regular no válida: x');
    expect(localize('Bank says no')).toBe('Bank says no');
    await setLanguage('fr', 'fr-FR');
    expect(localize(coded('syncMsg.unreadableSkipped', { count: 1 }))).toBe('1 opération illisible ignorée');
  });
});

/** Every coded('…') / new CodedError('…') key in core exists in the translations. */
describe('keys used by core', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
    });
  const used = new Set(
    files(join(__dirname, '../../../packages/core/src')).flatMap((p) => [...readFileSync(p, 'utf8').matchAll(/(?:coded|CodedError)\('([\w.]+)'/g)].map((m) => m[1]!)),
  );
  // PriceError builds its keys from a reason.
  for (const r of ['badKey', 'quota', 'offline', 'notFound', 'noCurrency', 'other']) used.add(`errors.prices.${r}`);
  it('finds the keys', () => expect(used.size).toBeGreaterThan(10));
  it.each([...used])('%s', (key) => {
    for (const l of LANGUAGES) expect(i18n.exists(key, { lng: l }) || i18n.exists(key, { lng: l, count: 2 }), `${l}: ${key}`).toBe(true);
  });
});
