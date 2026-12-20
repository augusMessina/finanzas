import { afterAll, describe, expect, it } from 'vitest';
import { shapeOf } from '../src/renderer/src/components/Odometer.tsx';
import * as f from '../src/renderer/src/lib/format.ts';

/** The odometer must read back exactly what money() and percent() print, in every locale. */
describe('Odometer shape', () => {
  afterAll(() => f.setFormatLocale('en-IE'));

  it('Spanish: euro after, a non-breaking space before it', () => {
    f.setFormatLocale('es-ES');
    const s = shapeOf(f.moneyNumberParts(3085042));
    expect(s).toMatchObject({ prefix: '', suffix: ' €', scaled: 3085042, decimals: 2, group: '.', point: ',' });
    expect(s.label).toBe(f.money(3085042));
    expect(shapeOf(f.moneyNumberParts(-840)).label).toBe(f.money(-840));
    // es-ES groups 4-digit numbers only because format.ts asks it to.
    expect(shapeOf(f.moneyNumberParts(668031)).group).toBe('.');
    expect(shapeOf(f.percentNumberParts(0.42))).toMatchObject({ suffix: '%', scaled: 42, decimals: 0, label: f.percent(0.42) });
  });

  it('English: euro and minus before the digits', () => {
    f.setFormatLocale('en-IE');
    const s = shapeOf(f.moneyNumberParts(-3085042));
    expect(s).toMatchObject({ prefix: '−€', suffix: '', scaled: 3085042, group: ',', point: '.' });
    expect(s.label).toBe(f.money(-3085042));
    expect(shapeOf(f.moneyNumberParts(840)).group).toBeNull();
  });

  it('French: narrow spaces between groups and before the percent sign', () => {
    f.setFormatLocale('fr-FR');
    expect(shapeOf(f.moneyNumberParts(3085042)).label).toBe(f.money(3085042));
    expect(shapeOf(f.percentNumberParts(0.425, 1))).toMatchObject({ scaled: 425, decimals: 1, label: f.percent(0.425, 1) });
  });
});
