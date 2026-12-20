import { createHash } from 'node:crypto';

/**
 * Redacts an Enable Banking response so it can be kept as a test fixture.
 * Replaces IBANs, identifiers and people's names with deterministic fakes (same input → same fake,
 * so relationships between transactions survive). Merchant text in remittance_information is kept
 * because it's what categorization works on, so review recordings before sharing them.
 */
export function redact(value: unknown): unknown {
  return walk(value, undefined);
}

const ID_KEYS = new Set([
  'uid',
  'session_id',
  'authorization_id',
  'identification_hash',
  'psu_id_hash',
  'transaction_id',
  'entry_reference',
  'reference_number',
  'identification',
  'continuation_key',
]);
const NAME_PARENTS = new Set(['creditor', 'debtor', 'ultimate_creditor', 'ultimate_debtor']);

function walk(v: unknown, key: string | undefined, parent?: string): unknown {
  if (Array.isArray(v)) {
    if (key === 'identification_hashes') return v.map((x) => fakeId(String(x)));
    return v.map((x) => walk(x, undefined, key));
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(v)) out[k] = walk(child, k, key);
    return out;
  }
  if (typeof v !== 'string' || key === undefined) return v;
  if (key === 'iban') return fakeIban(v);
  if (ID_KEYS.has(key)) return fakeId(v);
  if (key === 'name' && parent && NAME_PARENTS.has(parent)) return `Nombre ${short(v)}`;
  if (key === 'postal_address' || key === 'address_line') return 'REDACTED';
  return v;
}

function short(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 6).toUpperCase();
}

function fakeId(s: string): string {
  return `redacted-${createHash('sha256').update(s).digest('hex').slice(0, 16)}`;
}

function fakeIban(iban: string): string {
  const digits = BigInt('0x' + createHash('sha256').update(iban).digest('hex').slice(0, 16))
    .toString()
    .padStart(20, '0')
    .slice(0, 20);
  return `ES00${digits}`;
}
