/**
 * Display formatting for amounts, dates and months, in the locale picked by setFormatLocale()
 * (the UI language, with the OS region when it matches: see shared/i18n/languages.ts).
 * Amounts are always euros. Call sites read these at render time; the app remounts on a
 * language change, so nothing caches a formatted string.
 */
import { i18n } from '../../../shared/i18n/i18n.ts';

function build(locale: string) {
  const lang = new Intl.Locale(locale).language;
  return {
    locale,
    lang,
    // es-ES omits the thousands separator for 4-digit numbers by default ("6680,31 €"); always group.
    eur: new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', useGrouping: 'always' }),
    eur0: new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: 'always' }),
    int: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    pct: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }),
    pct1: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    eurWhole: new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    shortDate: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    month: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    monthShort: new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }),
    monthName: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }),
    rtf: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }),
    list: new Intl.ListFormat(locale, { type: 'conjunction' }),
  };
}

// Until initLocale() runs: the fallback language's format.
let f = build('en-IE');

export function setFormatLocale(locale: string): void {
  if (locale !== f.locale) f = build(locale);
}

export const formatLocaleInUse = () => f.locale;

/** The design uses the true minus sign. */
const minus = (s: string) => s.replace('-', '\u2212');
/**
 * The design's Spanish dates: "17 nov 2026", not "17 de nov. de 2026". Other languages keep
 * Intl's output (French abbreviations keep their dot, as French typography wants).
 */
function tidy(s: string): string {
  return f.lang === 'es' ? s.replace(/\.$/, '').replace(/ de /g, ' ').replace(/\bsept\b/, 'sep') : s;
}
const cap = (s: string) => s.charAt(0).toLocaleUpperCase(f.locale) + s.slice(1);

/** "1.680,00 €", "−€8.40". */
export const money = (cents: number | null | undefined) => (cents == null ? '—' : minus(f.eur.format(cents / 100)));
/** Like money(), without the cents when they are zero: "40 €", "40,50 €". */
export const moneyShort = (cents: number) => (cents % 100 === 0 ? minus(f.eurWhole.format(cents / 100)) : money(cents));
/** Like money(), with "+" on positive amounts. */
export const signed = (cents: number) => (cents > 0 ? `+${money(cents)}` : money(cents));
/** A number with up to `max` decimals: "1,5", "1.5". */
export const decimal = (n: number, max = 1) => new Intl.NumberFormat(f.locale, { maximumFractionDigits: max }).format(n);
/** A count with the locale's grouping: "1.234", "1,234". */
export const integer = (n: number) => f.int.format(n);
/** Whole euros without the symbol, for axes and dense tables: "1.680". */
export const euros0 = (cents: number) => minus(f.eur0.format(Math.round(cents / 100)));

/** Splits for the big numbers at the decimal separator: ["30.850", ",42 €"], ["€30,850", ".42"]. */
export function moneyParts(cents: number): [string, string] {
  const parts = f.eur.formatToParts(cents / 100);
  const i = parts.findIndex((p) => p.type === 'decimal');
  const join = (ps: Intl.NumberFormatPart[]) => minus(ps.map((p) => p.value).join(''));
  return i < 0 ? [join(parts), ''] : [join(parts.slice(0, i)), join(parts.slice(i))];
}

/** money() as Intl parts, for the Odometer. */
export const moneyNumberParts = (cents: number) => f.eur.formatToParts(cents / 100);
/** percent() as Intl parts, for the Odometer (es-ES loses its space, as in percent()). */
export function percentNumberParts(r: number, decimals: 0 | 1 = 0): Intl.NumberFormatPart[] {
  const parts = (decimals ? f.pct1 : f.pct).formatToParts(r);
  return f.lang === 'es' ? parts.filter((p) => !(p.type === 'literal' && /^\s+$/u.test(p.value))) : parts;
}

const toDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
/** "30 nov 2026", "30 Nov 2026" */
export const date = (iso: string | null | undefined) => (iso ? tidy(f.date.format(toDate(iso))) : '—');
/** "1–30 nov 2026", "Nov 1 – 30, 2026" */
export const dateRange = (from: string, to: string) => tidy(f.date.formatRange(toDate(from), toDate(to)));
/** "17 dic" this year, "17 dic 2025" otherwise (lists can span several years). */
export const shortDate = (iso: string) => {
  const d = toDate(iso);
  return d.getFullYear() === new Date().getFullYear() ? tidy(f.shortDate.format(d)) : date(iso);
};
/** "Hoy 09:12", "Ayer 21:12", "28 nov 09:12"; `inline` lowercases "hoy"/"ayer" for mid-sentence use. */
export function dayTime(iso: string | null | undefined, { inline = false } = {}): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const t = f.time.format(d);
  const word = (w: string) => (inline ? w.toLocaleLowerCase(f.locale) : w);
  if (same(d, today)) return `${word(i18n.t('format.today'))} ${t}`;
  if (same(d, yesterday)) return `${word(i18n.t('format.yesterday'))} ${t}`;
  return `${shortDate(iso)} ${t}`;
}
export const time = (iso: string) => f.time.format(new Date(iso));
/** "42%"; French "42 %". (es-ES also puts a space there; the design doesn't.) `decimals`: 0 or 1. */
export function percent(r: number | null | undefined, decimals: 0 | 1 = 0): string {
  if (r == null) return '—';
  const s = (decimals ? f.pct1 : f.pct).format(r);
  return minus(f.lang === 'es' ? s.replace(/\s/u, '') : s);
}

/** "+11,8%", "−2,5%" */
export const signedPercent = (r: number) => `${Math.round(r * 1000) > 0 ? '+' : ''}${percent(Math.round(r * 1000) / 1000 || 0, 1)}`;

const monthDate = (m: string) => new Date(`${m}-01T00:00:00Z`);
/** "Noviembre 2026" */
export const monthLabel = (m: string) => cap(tidy(f.month.format(monthDate(m))));
/** "nov" */
export const monthShort = (m: string) => tidy(f.monthShort.format(monthDate(m)));
/** "noviembre" */
export const monthName = (m: string) => f.monthName.format(monthDate(m));
/** "Noviembre", "November" */
export const monthNameCap = (m: string) => cap(monthName(m));

/**
 * Euros typed by the user → cents; undefined if empty or invalid. Reads the locale's own
 * format ("1.234,5" in Spain, "1,234.5" in Ireland) and, when the locale's decimal separator
 * isn't there, the other one before 1–2 final digits ("12.5" in Spain is 12,50 €).
 */
export function parseAmount(s: string, { allowNegative = false } = {}): number | undefined {
  const parts = f.eur.formatToParts(12345.6);
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.';
  const other = decimal === ',' ? '.' : ',';
  let t = s.replace(/[\s\u00a0\u202f€]/g, '').replace('\u2212', '-');
  if (!t.includes(decimal)) {
    const m = t.match(new RegExp(`^(.*)\\${other}(\\d{1,2})$`));
    if (m) t = `${m[1]}${decimal}${m[2]}`;
  }
  // Whatever separator is left is grouping.
  t = t.split(other).join('').replace(decimal, '.');
  const n = Number(t);
  return s.trim() && Number.isFinite(n) && (allowNegative || n >= 0) ? Math.round(n * 100) : undefined;
}
/**
 * A number typed by the user with any number of decimals (units, prices); undefined if empty,
 * invalid or negative. Like parseAmount(), the other decimal mark works too, except before
 * exactly three digits, where it's read as grouping ("1.234" in Spain is 1234).
 */
export function parseDecimal(s: string): number | undefined {
  const decimal = f.eur.formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';
  const other = decimal === ',' ? '.' : ',';
  let t = s.replace(/[\s\u00a0\u202f€]/g, '');
  if (!t.includes(decimal) && t.split(other).length === 2 && !/^[1-9]\d{0,2}[.,]\d{3}$/.test(t)) t = t.replace(other, decimal);
  t = t.split(other).join('').replace(decimal, '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : undefined;
}
/** Euros for a graph's axis, with cents only when its steps need them: "3.000 €", "77,50 €". */
export const axisEuros = (n: number, step: number) => (Number.isInteger(step) ? minus(f.eurWhole.format(n)) : step < 0.02 ? unitPrice(n) : minus(f.eur.format(n)));
/** A price in euros worked out from others: to the cent, or finer when it's under a euro. */
export const euroPrice = (n: number) => unitPrice(n < 1 ? n : Math.round(n * 100) / 100);
/** A price per unit, in its own currency: at least cents, up to four decimals ("62,3302 €", "174,08 US$"). */
export const unitPrice = (n: number, currency = 'EUR') => new Intl.NumberFormat(f.locale, { style: 'currency', currency, useGrouping: 'always', maximumFractionDigits: 4 }).format(n);
/** "USD · dólar estadounidense" */
export const currencyLabel = (code: string) => `${code} · ${new Intl.DisplayNames(f.locale, { type: 'currency' }).of(code) ?? code}`;
/** Cents → what parseAmount() reads back: "12,5" in Spain, "12.5" in Ireland. */
export const amountInput = (cents: number) => new Intl.NumberFormat(f.locale, { useGrouping: false, maximumFractionDigits: 2 }).format(cents / 100);

/** "CaixaBank y Openbank", "A, B and C". */
export const list = (items: readonly string[]) => f.list.format(items);

/** "hace 5 minutos", "5 minutes ago" … */
export function ago(iso: string | null | undefined): string {
  if (!iso) return i18n.t('format.never');
  const secs = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(secs);
  if (abs < 60) return i18n.t('format.justNow');
  if (abs < 3600) return f.rtf.format(Math.round(secs / 60), 'minute');
  if (abs < 86_400) return f.rtf.format(Math.round(secs / 3600), 'hour');
  return f.rtf.format(Math.round(secs / 86_400), 'day');
}

const pad = (n: number) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const currentMonth = () => localDate().slice(0, 7);
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}
