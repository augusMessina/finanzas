/** IBAN length per country (the SEPA area and the UK). */
const LENGTHS: Record<string, number | undefined> = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28,
  IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22,
};

/** Replaces the IBANs inside a text with "···1234", written together or in groups, anywhere in it. */
export function maskIbans(text: string): string {
  let out = '';
  let pos = 0;
  for (const m of text.matchAll(/(?=([A-Z]{2})\d{2})/gi)) {
    const start = m.index;
    const length = LENGTHS[m[1]!.toUpperCase()];
    if (start < pos || !length) continue;
    const grouped = new RegExp(`^(?:[A-Z0-9][\\s.-]?){${length - 1}}[A-Z0-9]`, 'i').exec(text.slice(start))?.[0];
    let found = grouped && isIban(grouped.replace(/[\s.-]/g, '')) ? grouped : null;
    if (!found) {
      // Cut short or mistyped by the bank: a long unbroken run that starts like one, mostly digits.
      const run = /^[A-Z0-9]+/i.exec(text.slice(start))![0];
      const standsAlone = start === 0 || !/[A-Z0-9]/i.test(text[start - 1]!);
      if (standsAlone && run.length >= 12 && run.length <= 34 && run.replace(/\D/g, '').length >= 10) found = run;
    }
    if (!found) continue;
    out += `${text.slice(pos, start)}···${found.replace(/[\s.-]/g, '').slice(-4)}`;
    pos = start + found.length;
  }
  return out + text.slice(pos);
}

/** The ISO 13616 check digits. */
function isIban(s: string): boolean {
  const digits = (s.slice(4) + s.slice(0, 4)).toUpperCase().replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}
