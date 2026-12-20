/** "ES1200000000000000001234" → "ES12 •••• 1234". */
export function maskIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const s = iban.replace(/\s/g, '');
  return s.length < 8 ? s : `${s.slice(0, 4)} •••• ${s.slice(-4)}`;
}
