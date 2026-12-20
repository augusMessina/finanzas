/** "ie00 b03h d191" → "IE00B03HD191", or null unless it's a real ISIN (format and check digit). */
export function parseIsin(input: string): string | null {
  const isin = input.replace(/[\s -]/g, '').toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return null;
  // Letters become two digits (A = 10 … Z = 35), then the Luhn check.
  const digits = [...isin].map((c) => parseInt(c, 36)).join('');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0 ? isin : null;
}
