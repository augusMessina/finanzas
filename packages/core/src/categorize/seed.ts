import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { categories, rules, settings, transactions } from '../db/schema.ts';
import { rulesFor, type RuleCountry } from './seed-rules.ts';

/** neutral: never counts as income or spending (e.g. money held for someone else). */
export type CategoryKind = 'expense' | 'income' | 'other' | 'neutral';

export const SEED_LANGUAGES = ['en', 'es', 'fr'] as const;
export type SeedLanguage = (typeof SEED_LANGUAGES)[number];

export interface SeedCategory {
  /** Stable identity, kept in categories.seed_key so a rename doesn't lose track of it. */
  key: string;
  /** Name in each language; the database gets the one of the language on first run. */
  names: Record<SeedLanguage, string>;
  kind: CategoryKind;
  color: string;
  /** lucide-react icon name */
  icon: string;
  /** Only seeded in these languages (e.g. Bizum, a Spanish payment system). */
  only?: SeedLanguage[];
}

const cat = (key: string, en: string, es: string, fr: string, kind: CategoryKind, color: string, icon: string, only?: SeedLanguage[]): SeedCategory => ({
  key,
  names: { en, es, fr },
  kind,
  color,
  icon,
  ...(only && { only }),
});

export const DEFAULT_CATEGORIES: SeedCategory[] = [
  cat('groceries', 'Groceries', 'Supermercado', 'Courses', 'expense', '#F5A524', 'shopping-cart'),
  cat('housing', 'Housing/Rent', 'Vivienda/Alquiler', 'Logement/Loyer', 'expense', '#9B87F5', 'house'),
  cat('utilities', 'Utilities', 'Suministros', 'Énergie et télécoms', 'expense', '#22B8CF', 'zap'),
  cat('restaurants', 'Eating out', 'Restaurantes', 'Restaurants', 'expense', '#F472B6', 'utensils'),
  cat('transport', 'Transport', 'Transporte', 'Transports', 'expense', '#60A5FA', 'car'),
  cat('travel', 'Travel', 'Viajes', 'Voyages', 'expense', '#2DD4BF', 'plane'),
  cat('subscriptions', 'Subscriptions', 'Suscripciones', 'Abonnements', 'expense', '#E879F9', 'repeat'),
  cat('health', 'Health', 'Salud', 'Santé', 'expense', '#FB7185', 'heart'),
  cat('insurance', 'Insurance', 'Seguros', 'Assurances', 'expense', '#94A3B8', 'shield'),
  cat('leisure', 'Leisure', 'Ocio', 'Loisirs', 'expense', '#FACC15', 'ticket'),
  cat('shopping', 'Shopping', 'Compras', 'Achats', 'expense', '#FB923C', 'shopping-bag'),
  cat('cash', 'Cash', 'Efectivo', 'Espèces', 'expense', '#A3E635', 'banknote'),
  cat('bizum', 'Bizum', 'Bizum', 'Bizum', 'expense', '#38BDF8', 'smartphone', ['es']),
  cat('fees', 'Bank fees', 'Comisiones', 'Frais bancaires', 'expense', '#A8A29E', 'receipt'),
  cat('taxes', 'Taxes', 'Impuestos', 'Impôts', 'expense', '#C084FC', 'landmark'),
  cat('salary', 'Salary', 'Nómina', 'Salaire', 'income', '#34D399', 'briefcase'),
  cat('interest', 'Interest', 'Intereses', 'Intérêts', 'income', '#4ADE80', 'percent'),
  cat('otherIncome', 'Other income', 'Otros ingresos', 'Autres revenus', 'income', '#86EFAC', 'circle-plus'),
  cat('other', 'Other', 'Otros', 'Autres', 'other', '#9CA3AF', 'ellipsis'),
];

/** The default categories for a language, in order. */
export const defaultCategories = (language: SeedLanguage) => DEFAULT_CATEGORIES.filter((c) => !c.only || c.only.includes(language));

/** The first seed's look, replaced by the design palette in seed version 2. */
const V1_LOOK: { name: string; kind: CategoryKind; color: string; icon: string }[] = [
  { name: 'Supermercado', kind: 'expense', color: '#16a34a', icon: 'shopping-cart' },
  { name: 'Vivienda/Alquiler', kind: 'expense', color: '#7c3aed', icon: 'home' },
  { name: 'Suministros', kind: 'expense', color: '#0891b2', icon: 'plug-zap' },
  { name: 'Restaurantes', kind: 'expense', color: '#ea580c', icon: 'utensils' },
  { name: 'Transporte', kind: 'expense', color: '#2563eb', icon: 'car' },
  { name: 'Viajes', kind: 'expense', color: '#0d9488', icon: 'plane' },
  { name: 'Suscripciones', kind: 'expense', color: '#db2777', icon: 'repeat' },
  { name: 'Salud', kind: 'expense', color: '#dc2626', icon: 'heart-pulse' },
  { name: 'Seguros', kind: 'expense', color: '#475569', icon: 'shield' },
  { name: 'Ocio', kind: 'expense', color: '#9333ea', icon: 'gamepad-2' },
  { name: 'Compras', kind: 'expense', color: '#ca8a04', icon: 'shopping-bag' },
  { name: 'Efectivo', kind: 'expense', color: '#65a30d', icon: 'banknote' },
  { name: 'Bizum', kind: 'expense', color: '#0ea5e9', icon: 'smartphone' },
  { name: 'Comisiones', kind: 'expense', color: '#78716c', icon: 'receipt' },
  { name: 'Impuestos', kind: 'expense', color: '#b91c1c', icon: 'landmark' },
  { name: 'Nómina', kind: 'income', color: '#059669', icon: 'briefcase' },
  { name: 'Intereses', kind: 'income', color: '#10b981', icon: 'piggy-bank' },
  { name: 'Otros ingresos', kind: 'income', color: '#34d399', icon: 'plus-circle' },
  { name: 'Otros', kind: 'other', color: '#94a3b8', icon: 'circle-help' },
];

export { rulesFor, ruleCountry, RULE_COUNTRIES, type RuleCountry, type SeedRule } from './seed-rules.ts';

/** The Spanish rules, as databases got them before rules were per country. */
export const DEFAULT_RULES = rulesFor('ES');

export const SEED_VERSION = 2;

/**
 * Inserts default categories (named in `language`) and rules (common ones plus `country`'s)
 * on a fresh database. Safe to call
 * on every start: later calls never rename anything.
 */
export function ensureSeeded(db: Db, language: SeedLanguage = 'en', country: RuleCountry | null = null): void {
  const current = db.select().from(settings).where(eq(settings.key, 'seed_version')).get();
  if (current && Number(current.value) >= SEED_VERSION) return;

  db.transaction((tx) => {
    const fresh = (tx.select({ n: sql<number>`count(*)` }).from(categories).get()?.n ?? 0) === 0;
    if (fresh) {
      defaultCategories(language).forEach((c, i) => {
        tx.insert(categories)
          .values({ name: c.names[language], kind: c.kind, color: c.color, icon: c.icon, seedKey: c.key, sortOrder: i })
          .onConflictDoNothing()
          .run();
      });
    }
    if (!fresh && current && Number(current.value) < 2) {
      // v2: the design palette. Only categories still showing their v1 default look change.
      for (const v1 of V1_LOOK) {
        const next = DEFAULT_CATEGORIES.find((c) => c.names.es === v1.name);
        if (!next) continue;
        tx.update(categories)
          .set({ color: next.color, icon: next.icon })
          .where(and(eq(categories.name, v1.name), eq(categories.color, v1.color), eq(categories.icon, v1.icon)))
          .run();
      }
    }
    const hasRules = (tx.select({ n: sql<number>`count(*)` }).from(rules).get()?.n ?? 0) > 0;
    if (!hasRules) {
      const ids = new Map(tx.select().from(categories).all().map((c) => [c.seedKey, c.id]));
      rulesFor(country).forEach((r, i) => {
        const categoryId = ids.get(r.category);
        if (categoryId == null) return;
        tx.insert(rules)
          .values({
            priority: 1000 + i * 10,
            field: r.field,
            matchType: r.matchType,
            pattern: r.pattern,
            direction: r.direction ?? null,
            categoryId,
          })
          .run();
      });
    }
    tx.insert(settings)
      .values({ key: 'seed_version', value: SEED_VERSION })
      .onConflictDoUpdate({ target: settings.key, set: { value: SEED_VERSION } })
      .run();
  });
}

/**
 * Renames the default categories still called by their `from` name to their `to` name, so
 * choosing a language on the welcome screen also changes the categories just created in the
 * system language. Only while the database has no transactions: once there is history, the
 * names are the user's and a language change leaves them alone. Returns how many changed.
 */
export function renameDefaultCategories(db: Db, from: SeedLanguage, to: SeedLanguage): number {
  if (from === to) return 0;
  if ((db.select({ n: sql<number>`count(*)` }).from(transactions).get()?.n ?? 0) > 0) return 0;
  let changed = 0;
  db.transaction((tx) => {
    for (const c of DEFAULT_CATEGORIES) {
      if (c.names[from] === c.names[to]) continue;
      changed += tx
        .update(categories)
        .set({ name: c.names[to] })
        .where(and(eq(categories.seedKey, c.key), eq(categories.name, c.names[from])))
        .run().changes;
    }
  });
  return changed;
}
