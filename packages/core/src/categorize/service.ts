import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { categories, rules, transactions, type Category, type Rule } from '../db/schema.ts';
import { compileRule, categorize, suggestRule, validateRule, type CompiledRule, type RuleSpec } from './rules.ts';
import type { CategoryKind } from './seed.ts';
import { CodedError } from '../util/coded.ts';
import { plainColor } from '../util/color.ts';

export function loadCompiledRules(db: Db): CompiledRule[] {
  const out: CompiledRule[] = [];
  for (const r of db.select().from(rules).where(eq(rules.enabled, true)).orderBy(asc(rules.priority), asc(rules.id)).all()) {
    try {
      out.push({ id: r.id, categoryId: r.categoryId, test: compileRule(toSpec(r)) });
    } catch {
      // A broken rule (e.g. edited regex) must not stop categorization of everything else.
    }
  }
  return out;
}

function toSpec(r: Rule): RuleSpec {
  return {
    field: r.field as RuleSpec['field'],
    matchType: r.matchType as RuleSpec['matchType'],
    pattern: r.pattern,
    direction: (r.direction as RuleSpec['direction']) ?? null,
  };
}

export interface ApplyRulesOptions {
  /** `uncategorized`: only rows never categorized (after sync). `all`: re-apply to history. */
  scope: 'uncategorized' | 'all';
  /** Limit to these transaction ids. */
  ids?: number[];
}

/** Applies rules to transactions. Manual categories are never touched. Returns rows changed. */
export function applyRules(db: Db, opts: ApplyRulesOptions): number {
  const compiled = loadCompiledRules(db);
  const conds = [
    opts.scope === 'uncategorized'
      ? isNull(transactions.categorySource)
      : or(isNull(transactions.categorySource), eq(transactions.categorySource, 'rule')),
  ];
  if (opts.ids) conds.push(inArray(transactions.id, opts.ids));

  const rows = db
    .select({
      id: transactions.id,
      normalizedDescription: transactions.normalizedDescription,
      counterpartyName: transactions.counterpartyName,
      mcc: transactions.mcc,
      amountCents: transactions.amountCents,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
    })
    .from(transactions)
    .where(and(...conds))
    .all();

  let changed = 0;
  db.transaction((tx) => {
    for (const row of rows) {
      if (isReversal(row)) continue; // handled by applyReversals, which falls back to these rules
      const hit = categorize(row, compiled);
      const categoryId = hit?.categoryId ?? null;
      const categorySource = hit ? 'rule' : null;
      if (categoryId === row.categoryId && categorySource === row.categorySource) continue;
      tx.update(transactions).set({ categoryId, categorySource }).where(eq(transactions.id, row.id)).run();
      changed++;
    }
  });
  return changed + applyReversals(db, compiled);
}

/** Bank wording for a credit that cancels an earlier charge (CaixaBank: "ANUL.REINTEGRO"). */
const REVERSAL = /^anul(?:\.|acion\b|ado\b)|^anulacion|^devolucion (?:cargo|recibo|compra)/;
const REVERSAL_MAX_DAYS = 3;

function isReversal(t: { amountCents: number; normalizedDescription: string }): boolean {
  return t.amountCents > 0 && REVERSAL.test(t.normalizedDescription);
}

/**
 * A reversal takes the category of the charge it cancels (same account, same amount, within
 * 3 days, closest first), so a refunded duplicate Mercadona charge nets out in Supermercado.
 * Without a matching charge, the normal rules decide. Manual categories on the reversal are left
 * alone. Returns rows changed.
 */
export function applyReversals(
  db: Db,
  compiled: CompiledRule[] = loadCompiledRules(db),
  /** Only reconsider reversals on this account with this (positive) amount. */
  scope?: { accountId: string; amountCents: number },
): number {
  const conds = [
    sql`${transactions.amountCents} > 0`,
    or(isNull(transactions.categorySource), eq(transactions.categorySource, 'rule'))!,
    // Cheap SQL pre-filter for the REVERSAL regex below (all its alternatives start like this).
    sql`(${transactions.normalizedDescription} like 'anul%' or ${transactions.normalizedDescription} like 'devolucion %')`,
  ];
  if (scope) conds.push(eq(transactions.accountId, scope.accountId), eq(transactions.amountCents, scope.amountCents));
  const credits = db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amountCents: transactions.amountCents,
      date: transactions.date,
      normalizedDescription: transactions.normalizedDescription,
      counterpartyName: transactions.counterpartyName,
      mcc: transactions.mcc,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
    })
    .from(transactions)
    .where(and(...conds))
    .orderBy(asc(transactions.date), asc(transactions.id))
    .all()
    .filter(isReversal);
  if (credits.length === 0) return 0;

  let changed = 0;
  const used = new Set<number>();
  const day = 86_400_000;
  db.transaction((tx) => {
    for (const c of credits) {
      const at = Date.parse(c.date);
      // One unreadable date mustn't stop the rest (nor the sync this runs after).
      if (Number.isNaN(at)) continue;
      const from = new Date(at - REVERSAL_MAX_DAYS * day).toISOString().slice(0, 10);
      const to = new Date(at + REVERSAL_MAX_DAYS * day).toISOString().slice(0, 10);
      // Plain date-string bounds so the (account, amount) index does the work.
      const debits = tx
        .select({ id: transactions.id, date: transactions.date, categoryId: transactions.categoryId })
        .from(transactions)
        .where(
          and(
            eq(transactions.accountId, c.accountId),
            eq(transactions.amountCents, -c.amountCents),
            gte(transactions.date, from),
            lte(transactions.date, to),
          ),
        )
        .all()
        .filter((d) => !used.has(d.id))
        .sort((a, b) => Math.abs(Date.parse(a.date) - at) - Math.abs(Date.parse(b.date) - at) || a.id - b.id);
      const match = debits[0];
      if (match) used.add(match.id);
      const categoryId = match ? match.categoryId : (categorize(c, compiled)?.categoryId ?? null);
      const target = { categoryId, categorySource: categoryId == null ? null : 'rule' };
      if (target.categoryId === c.categoryId && target.categorySource === c.categorySource) continue;
      tx.update(transactions).set(target).where(eq(transactions.id, c.id)).run();
      changed++;
    }
  });
  return changed;
}

/** Manual recategorization. `null` clears the category and lets rules decide again. */
export function setTransactionCategory(db: Db, transactionId: number, categoryId: number | null): void {
  if (categoryId == null) {
    db.update(transactions).set({ categoryId: null, categorySource: null }).where(eq(transactions.id, transactionId)).run();
    applyRules(db, { scope: 'uncategorized', ids: [transactionId] });
    return;
  }
  const t = db
    .update(transactions)
    .set({ categoryId, categorySource: 'manual' })
    .where(eq(transactions.id, transactionId))
    .returning({ accountId: transactions.accountId, amountCents: transactions.amountCents })
    .get();
  // A reversal of this charge (same account, opposite amount) follows its new category.
  if (t && t.amountCents < 0) applyReversals(db, undefined, { accountId: t.accountId, amountCents: -t.amountCents });
}

/** Draft rule for "always categorize like this"; the UI can let the user tweak it before saving. */
export function suggestRuleForTransaction(db: Db, transactionId: number): RuleSpec {
  const t = db.select().from(transactions).where(eq(transactions.id, transactionId)).get();
  if (!t) throw new Error(`Transaction ${transactionId} not found`);
  return suggestRule(t);
}

export interface RulePreview {
  matches: number;
  wouldChange: number;
  sample: { id: number; date: string; description: string; amountCents: number }[];
}

/**
 * What a rule would do if it were placed first: how many non-manual transactions it matches and
 * how many of those would end up in a different category. Used before "always categorize like this".
 */
export function previewRule(db: Db, spec: RuleSpec, categoryId?: number, sampleSize = 5): RulePreview {
  const test = compileRule(spec);
  const rows = db
    .select({
      id: transactions.id,
      date: transactions.date,
      description: transactions.description,
      normalizedDescription: transactions.normalizedDescription,
      counterpartyName: transactions.counterpartyName,
      mcc: transactions.mcc,
      amountCents: transactions.amountCents,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    .where(or(isNull(transactions.categorySource), eq(transactions.categorySource, 'rule')))
    .orderBy(desc(transactions.date))
    .all()
    .filter((t) => test(t));
  return {
    matches: rows.length,
    wouldChange: categoryId == null ? rows.length : rows.filter((t) => t.categoryId !== categoryId).length,
    sample: rows.slice(0, sampleSize).map((t) => ({ id: t.id, date: t.date, description: t.description, amountCents: t.amountCents })),
  };
}

export interface NewRule extends RuleSpec {
  categoryId: number;
  /** Where to put it. Default `top`: user rules beat the seeded ones. */
  position?: 'top' | 'bottom';
}

export function createRule(db: Db, rule: NewRule): Rule {
  validateRule(rule);
  const agg = db
    .select({ min: sql<number | null>`min(${rules.priority})`, max: sql<number | null>`max(${rules.priority})` })
    .from(rules)
    .get();
  const priority = rule.position === 'bottom' ? (agg?.max ?? 0) + 10 : (agg?.min ?? 1000) - 10;
  return db
    .insert(rules)
    .values({
      priority,
      field: rule.field,
      matchType: rule.matchType,
      pattern: rule.pattern,
      direction: rule.direction ?? null,
      categoryId: rule.categoryId,
    })
    .returning()
    .get();
}

/**
 * "Always categorize like this": sets the category on the transaction (manual) and creates a rule,
 * then applies rules to every non-manual transaction so similar past ones follow.
 */
export function categorizeAlways(
  db: Db,
  transactionId: number,
  categoryId: number,
  spec?: RuleSpec,
): { rule: Rule; affected: number } {
  setTransactionCategory(db, transactionId, categoryId);
  const rule = createRule(db, { ...(spec ?? suggestRuleForTransaction(db, transactionId)), categoryId });
  const affected = applyRules(db, { scope: 'all' });
  return { rule, affected };
}

export function updateRule(db: Db, id: number, patch: Partial<NewRule & { enabled: boolean }>): Rule {
  const current = db.select().from(rules).where(eq(rules.id, id)).get();
  if (!current) throw new Error(`Rule ${id} not found`);
  const next = { ...toSpec(current), ...patch };
  validateRule(next);
  return db
    .update(rules)
    .set({
      field: next.field,
      matchType: next.matchType,
      pattern: next.pattern,
      direction: next.direction ?? null,
      ...(patch.categoryId != null ? { categoryId: patch.categoryId } : {}),
      ...(patch.enabled != null ? { enabled: patch.enabled } : {}),
    })
    .where(eq(rules.id, id))
    .returning()
    .get();
}

export function deleteRule(db: Db, id: number): void {
  db.delete(rules).where(eq(rules.id, id)).run();
}

/** Sets priorities from the given order (first = highest priority). Missing rules keep their place after. */
export function reorderRules(db: Db, orderedIds: number[]): void {
  db.transaction((tx) => {
    const rest = tx
      .select({ id: rules.id })
      .from(rules)
      .orderBy(asc(rules.priority), asc(rules.id))
      .all()
      .map((r) => r.id)
      .filter((id) => !orderedIds.includes(id));
    [...orderedIds, ...rest].forEach((id, i) => {
      tx.update(rules).set({ priority: (i + 1) * 10 }).where(eq(rules.id, id)).run();
    });
  });
}

export interface RuleWithCategory extends Rule {
  categoryName: string;
  matchCount: number;
}

/** Rules in priority order, with how many transactions each currently categorizes. */
export function listRules(db: Db): RuleWithCategory[] {
  const counts = new Map<number, number>();
  const compiled = loadCompiledRules(db);
  const rows = db
    .select({
      normalizedDescription: transactions.normalizedDescription,
      counterpartyName: transactions.counterpartyName,
      mcc: transactions.mcc,
      amountCents: transactions.amountCents,
    })
    .from(transactions)
    .where(or(isNull(transactions.categorySource), eq(transactions.categorySource, 'rule')))
    .all();
  for (const r of rows) {
    const hit = categorize(r, compiled);
    if (hit) counts.set(hit.id, (counts.get(hit.id) ?? 0) + 1);
  }
  return db
    .select({ rule: rules, categoryName: categories.name })
    .from(rules)
    .innerJoin(categories, eq(rules.categoryId, categories.id))
    .orderBy(asc(rules.priority), asc(rules.id))
    .all()
    .map(({ rule, categoryName }) => ({ ...rule, categoryName, matchCount: counts.get(rule.id) ?? 0 }));
}

export function listCategories(db: Db): Category[] {
  const rows = db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.name)).all();
  for (const c of rows) c.color = plainColor(c.color);
  return rows;
}

export function createCategory(
  db: Db,
  c: { name: string; kind?: CategoryKind; color?: string; icon?: string },
): Category {
  const name = c.name.trim();
  if (!name) throw new CodedError('errors.emptyName');
  const max = db.select({ m: sql<number | null>`max(${categories.sortOrder})` }).from(categories).get()?.m ?? 0;
  return db
    .insert(categories)
    .values({ name, kind: c.kind ?? 'expense', color: c.color ?? '#94a3b8', icon: c.icon ?? 'tag', sortOrder: max + 1 })
    .returning()
    .get();
}

export function updateCategory(
  db: Db,
  id: number,
  patch: Partial<{ name: string; kind: CategoryKind; color: string; icon: string; sortOrder: number }>,
): Category {
  return db.update(categories).set(patch).where(eq(categories.id, id)).returning().get();
}

/**
 * Deletes a category. Its rules are deleted (cascade), its transactions become uncategorized
 * and go back through the rules.
 */
export function deleteCategory(db: Db, id: number): void {
  const affected = db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.categoryId, id))
    .all()
    .map((r) => r.id);
  db.transaction((tx) => {
    tx.update(transactions).set({ categoryId: null, categorySource: null }).where(eq(transactions.categoryId, id)).run();
    tx.delete(categories).where(eq(categories.id, id)).run();
  });
  if (affected.length) applyRules(db, { scope: 'uncategorized', ids: affected });
}
