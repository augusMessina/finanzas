import { normalizeText } from '../sync/normalize.ts';
import { CodedError } from '../util/coded.ts';

export type RuleField = 'description' | 'counterparty' | 'mcc' | 'any';
export type RuleMatchType = 'contains' | 'regex' | 'equals';
export type RuleDirection = 'in' | 'out';

export interface RuleSpec {
  field: RuleField;
  matchType: RuleMatchType;
  pattern: string;
  direction?: RuleDirection | null;
}

/** The transaction fields rules look at. */
export interface Categorizable {
  normalizedDescription: string;
  counterpartyName: string | null;
  mcc: string | null;
  amountCents: number;
}

export interface CompiledRule<Id = number> {
  id: Id;
  categoryId: number;
  test: (t: Categorizable) => boolean;
}

export const RULE_FIELDS: RuleField[] = ['description', 'counterparty', 'mcc', 'any'];
export const RULE_MATCH_TYPES: RuleMatchType[] = ['contains', 'regex', 'equals'];

/** Throws a readable error if the rule can't work (bad regex, empty pattern, unknown field). */
export function validateRule(spec: RuleSpec): void {
  if (!RULE_FIELDS.includes(spec.field)) throw new Error(`Invalid rule field: ${spec.field}`);
  if (!RULE_MATCH_TYPES.includes(spec.matchType)) throw new Error(`Invalid rule match type: ${spec.matchType}`);
  if (spec.direction != null && spec.direction !== 'in' && spec.direction !== 'out') {
    throw new Error(`Invalid rule direction: ${spec.direction}`);
  }
  if (!spec.pattern.trim()) throw new CodedError('errors.rules.emptyPattern');
  if (spec.matchType === 'regex') {
    try {
      new RegExp(spec.pattern, 'i');
    } catch (e) {
      throw new CodedError('errors.rules.badRegex', { detail: (e as Error).message });
    }
  }
}

/** Builds a fast predicate. Text is compared normalized (lowercase, no accents, single spaces). */
export function compileRule(spec: RuleSpec): (t: Categorizable) => boolean {
  validateRule(spec);
  const textOf = fieldGetter(spec.field);
  let matchText: (s: string) => boolean;
  if (spec.matchType === 'regex') {
    const re = new RegExp(spec.pattern, 'i');
    matchText = (s) => re.test(s);
  } else {
    const p = spec.field === 'mcc' ? spec.pattern.trim() : normalizeText(spec.pattern);
    matchText = spec.matchType === 'equals' ? (s) => s === p : (s) => s.includes(p);
  }
  const dir = spec.direction ?? null;
  return (t) => {
    if (dir === 'in' && t.amountCents < 0) return false;
    if (dir === 'out' && t.amountCents > 0) return false;
    return textOf(t).some(matchText);
  };
}

function fieldGetter(field: RuleField): (t: Categorizable) => string[] {
  switch (field) {
    case 'description':
      return (t) => [t.normalizedDescription];
    case 'counterparty':
      return (t) => (t.counterpartyName ? [normalizeText(t.counterpartyName)] : []);
    case 'mcc':
      return (t) => (t.mcc ? [t.mcc] : []);
    case 'any':
      return (t) => [t.normalizedDescription, ...(t.counterpartyName ? [normalizeText(t.counterpartyName)] : [])];
  }
}

/** First matching rule wins (rules must already be sorted by priority). */
export function categorize<Id>(t: Categorizable, rules: CompiledRule<Id>[]): CompiledRule<Id> | undefined {
  return rules.find((r) => r.test(t));
}

/**
 * Proposes a rule that would match "transactions like this one":
 * the counterparty if there is one, otherwise the merchant part of the description
 * (text before the first reference/number), otherwise the exact description.
 */
export function suggestRule(t: Pick<Categorizable, 'normalizedDescription' | 'counterpartyName'>): RuleSpec {
  if (t.counterpartyName?.trim()) {
    const pattern = normalizeText(t.counterpartyName);
    // A very short name is inside many others.
    return { field: 'counterparty', matchType: pattern.length >= 4 ? 'contains' : 'equals', pattern };
  }
  const merchant = merchantKey(t.normalizedDescription);
  if (merchant.length >= 4) return { field: 'description', matchType: 'contains', pattern: merchant };
  return { field: 'description', matchType: 'equals', pattern: t.normalizedDescription };
}

const CARD_PREFIXES = [/^compra (?:tarj\.?|tarjeta|con tarjeta)\s+(?:(?=\S*x{3})\S+\s+)?/, /^pago (?:movil|con movil) en\s+/, /^compra en\s+/, /^recibo\s+/];

/** Leading words of a description up to the first token that looks like a reference (a number, or 3+ digits). */
export function merchantKey(normalizedDescription: string): string {
  let s = normalizedDescription;
  for (const re of CARD_PREFIXES) s = s.replace(re, '');
  const out: string[] = [];
  for (const tok of s.split(' ')) {
    if (/^\d+$/.test(tok) || (tok.match(/\d/g)?.length ?? 0) >= 3) break;
    out.push(tok);
  }
  return out.join(' ').replace(/[\s,.;:*-]+$/, '').trim();
}
