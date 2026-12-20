import type { RuleSpec } from '@finanzas/core';
import { i18n } from '../../../shared/i18n/i18n.ts';

export const RULE_FIELDS = ['description', 'counterparty', 'mcc', 'any'] as const satisfies readonly RuleSpec['field'][];

export const fieldLabel = (f: RuleSpec['field']) => i18n.t(`rules.field.${f}`);
export const matchLabel = (m: RuleSpec['matchType']) => i18n.t(`rules.match.${m}`);
export const directionLabel = (d: 'in' | 'out') => i18n.t(`rules.direction.${d}`);

/** "Descripción contiene" — the start of a rule sentence; the quoted pattern follows. */
export function ruleLead(r: Pick<RuleSpec, 'field' | 'matchType'>) {
  return i18n.t('rules.lead', { field: fieldLabel(r.field), match: matchLabel(r.matchType) });
}

/** Readable form of a pattern: regex alternatives become "nomina · salario · paga extra". */
export function patternText(r: Pick<RuleSpec, 'matchType' | 'pattern'>): string {
  if (r.matchType !== 'regex') return r.pattern;
  const plain = r.pattern
    .replace(/\\b/g, '')
    .replace(/\(\?:/g, '(')
    .replace(/\\(.)/g, '$1')
    .replace(/[()?^$]/g, '');
  return plain
    .split('|')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}
