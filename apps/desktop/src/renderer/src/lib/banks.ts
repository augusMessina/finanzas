import type { BankOption } from '../../../shared/ipc.ts';
import type { Language } from '../../../shared/i18n/languages.ts';

/** A bank as Enable Banking identifies it: the same name exists in several countries. */
export interface BankRef {
  name: string;
  country: string;
}

export const sameBank = (a: BankRef | null | undefined, b: BankRef | null | undefined) => !!a && !!b && a.name === b.name && a.country === b.country;

/**
 * Banks used across Europe, listed first when nothing is typed. Each entry is the start of the
 * bank's name as Enable Banking writes it (lowercase); a miss only means it isn't listed first.
 */
export const POPULAR = [
  'revolut', 'n26', 'ing', 'santander', 'bnp paribas', 'wise', 'bunq', 'caixabank', 'bbva', 'deutsche bank', 'commerzbank', 'sparkasse',
  'crédit agricole', 'société générale', 'la banque postale', 'unicredit', 'intesa sanpaolo', 'abn amro', 'rabobank', 'kbc', 'belfius',
  'erste', 'raiffeisen', 'nordea', 'danske bank', 'swedbank', 'seb', 'handelsbanken', 'millennium', 'pko', 'aib', 'bank of ireland',
];

/** Where a language is mostly spoken, for when the OS region isn't one Enable Banking covers. */
const LANGUAGE_COUNTRY: Partial<Record<Language, string>> = { es: 'ES', fr: 'FR' };

/** The user's country for ordering banks: the OS region, else the language's country, else none. */
export function homeCountry(systemLocale: string, language: Language, available: ReadonlySet<string>): string | null {
  let region: string | undefined;
  try {
    region = new Intl.Locale(systemLocale.replace('_', '-')).region;
  } catch {
    region = undefined;
  }
  if (region && available.has(region)) return region;
  const fallback = LANGUAGE_COUNTRY[language];
  return fallback && available.has(fallback) ? fallback : null;
}

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const popularRank = (name: string) => {
  const n = norm(name);
  const i = POPULAR.findIndex((p) => n.startsWith(norm(p)));
  return i < 0 ? POPULAR.length : i;
};

/**
 * What the chooser lists.
 * - Nothing typed: the popular banks (the home country's version of each; one per name when
 *   there's no home country), then the rest of the home country's banks.
 * - A search: every match, home country first, then popular ones, then by name.
 */
export function rankBanks(banks: BankOption[], query: string, home: string | null, compare: (a: string, b: string) => number, limit = 60): BankOption[] {
  const q = norm(query);
  const byName = (a: BankOption, b: BankOption) => compare(a.name, b.name) || a.country.localeCompare(b.country);
  const atHome = (b: BankOption) => (home && b.country === home ? 0 : 1);
  if (q) {
    return banks
      .filter((b) => norm(b.name).includes(q))
      .sort((a, b) => atHome(a) - atHome(b) || popularRank(a.name) - popularRank(b.name) || Number(!norm(a.name).startsWith(q)) - Number(!norm(b.name).startsWith(q)) || byName(a, b))
      .slice(0, limit);
  }
  const pool = home ? banks.filter((b) => b.country === home) : banks;
  const popular: BankOption[] = [];
  const seen = new Set<string>();
  for (const b of [...pool].filter((x) => popularRank(x.name) < POPULAR.length).sort((a, b) => popularRank(a.name) - popularRank(b.name) || byName(a, b))) {
    if (seen.has(b.name)) continue;
    seen.add(b.name);
    popular.push(b);
  }
  const rest = home ? pool.filter((b) => !popular.includes(b)).sort(byName) : [];
  return [...popular, ...rest].slice(0, limit);
}
