import { describe, expect, it } from 'vitest';
import { maskIbans } from '../src/util/iban.ts';

// The example IBANs from the public registry.
describe('maskIbans', () => {
  it.each([
    ['ES9121000418450200051332', '···1332'],
    ['a favor de es91-2100-0418-4502-0005-1332, gracias', 'a favor de ···1332, gracias'],
    ['IBANES9121000418450200051332', 'IBAN···1332'],
    ['GB29 NWBK 6016 1331 9268 19 RENT JUNE', '···6819 RENT JUNE'],
    ['FR14 2004 1010 0505 0001 3M02 606 y NL91ABNA0417164300', '···2606 y ···4300'],
    ['cut short: ES912100041845020005', 'cut short: ···0005'],
  ])('%s', (input, expected) => {
    expect(maskIbans(input)).toBe(expected);
  });

  it('leaves other text alone', () => {
    for (const s of ['COMPRA TARJ. 5540XXXXXXXX1234 MERCADONA', 'ES12 PAGO DE LUZ', 'Vanguard (IE00B03HD191, 12 units)', 'Factura 2026-11 n.º 123456789012', '']) expect(maskIbans(s)).toBe(s);
  });
});
