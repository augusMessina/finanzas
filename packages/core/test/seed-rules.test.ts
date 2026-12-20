import { describe, expect, it } from 'vitest';
import { categorize, compileRule, type Categorizable } from '../src/categorize/rules.ts';
import { DEFAULT_CATEGORIES, RULE_COUNTRIES, ruleCountry, rulesFor, type RuleCountry } from '../src/categorize/seed.ts';
import { normalizeText } from '../src/sync/normalize.ts';

const t = (desc: string, amount: number, counterparty: string | null = null): Categorizable => ({
  normalizedDescription: normalizeText(desc),
  counterpartyName: counterparty,
  mcc: null,
  amountCents: amount,
});
const categoryIn = (country: RuleCountry | null) => {
  const list = rulesFor(country);
  const compiled = list.map((r, i) => ({ id: i, categoryId: i, test: compileRule(r) }));
  return (desc: string, amount = -1000, counterparty: string | null = null) => {
    const hit = categorize(t(desc, amount, counterparty), compiled);
    return hit ? list[hit.id]!.category : null;
  };
};

describe('default rules per country', () => {
  const keys = new Set(DEFAULT_CATEGORIES.map((c) => c.key));
  it.each([null, ...RULE_COUNTRIES])('%s: every rule compiles, points at a category and needs some text', (country) => {
    for (const r of rulesFor(country)) {
      expect(keys.has(r.category), r.category).toBe(true);
      expect(() => new RegExp(r.pattern)).not.toThrow();
      // Patterns run on lowercased text: capitals would never match.
      expect(r.pattern, r.pattern).not.toMatch(/(?<!\\)[A-Z]/);
      if (r.field !== 'counterparty') expect(new RegExp(r.pattern).test(''), `${country} ${r.category} matches empty text`).toBe(false);
    }
  });

  // Descriptions as banks in each country write them (card merchants often truncated).
  it.each([
    ['PT', 'COMPRA PINGO DOCE LISBOA', -2300, 'groceries'],
    ['PT', 'TRF VENCIMENTO MARCO', 150000, 'salary'],
    ['PT', 'LEVANTAMENTO MULTIBANCO', -4000, 'cash'],
    ['PT', 'PAGAMENTO EDP COMERCIAL', -6000, 'utilities'],
    ['FR', 'CB LECLERC 12/11', -5400, 'groceries'],
    ['FR', 'VIR SEPA SALAIRE NOVEMBRE', 210000, 'salary'],
    ['FR', 'PRLV SEPA DGFIP IMPOT', -30000, 'taxes'],
    ['FR', 'CB PHARMACIE DU CENTRE', -1200, 'health'],
    ['FR', 'NAVIGO ANNUEL RATP', -8640, 'transport'],
    ['FR', 'RETRAIT DAB 14/11', -6000, 'cash'],
    ['BE', 'BANCONTACT DELHAIZE BRUXELLES', -3200, 'groceries'],
    ['BE', 'DOMICILIERING PROXIMUS', -5000, 'utilities'],
    ['NL', 'BEA ALBERT HEIJN 1234', -2500, 'groceries'],
    ['NL', 'NS GROEP IZ NS REIZIGERS', -900, 'transport'],
    ['NL', 'BELASTINGDIENST', -12000, 'taxes'],
    ['DE', 'REWE SAGT DANKE 4711', -3100, 'groceries'],
    ['DE', 'LOHN/GEHALT 11/2026', 280000, 'salary'],
    ['DE', 'DB VERTRIEB GMBH', -2990, 'transport'],
    ['DE', 'MIETE DEZEMBER', -95000, 'housing'],
    ['DE', 'KONTOFUHRUNG ENTGELT', -495, 'fees'],
    ['AT', 'BILLA DANKT 1234', -1800, 'groceries'],
    ['AT', 'OBB PERSONENVERKEHR', -2600, 'transport'],
    ['IT', 'PAGAMENTO POS ESSELUNGA', -4200, 'groceries'],
    ['IT', 'STIPENDIO NOVEMBRE', 190000, 'salary'],
    ['IT', 'PRELIEVO BANCOMAT', -5000, 'cash'],
    ['IT', 'ADDEBITO ENEL ENERGIA', -7000, 'utilities'],
    ['IE', 'POS TESCO STORES 3330', -4100, 'groceries'],
    ['IE', 'LEAP CARD TOPUP', -2000, 'transport'],
    ['GB', 'SAINSBURYS S/MKTS', -3000, 'groceries'],
    ['GB', 'TFL TRAVEL CH', -840, 'transport'],
    ['GB', 'HMRC SELF ASSESSMENT', -50000, 'taxes'],
    ['GB', 'COUNCIL TAX', -15000, 'taxes'],
    ['PL', 'BIEDRONKA 1234 WARSZAWA', -4500, 'groceries'],
    ['PL', 'ŻABKA Z1234 K.1', -1200, 'groceries'],
    ['PL', 'WYNAGRODZENIE ZA 11/2026', 650000, 'salary'],
    ['SE', 'ICA NARA KARLAPLAN', -3400, 'groceries'],
    ['SE', 'LÖN', 3500000, 'salary'],
    ['DK', 'FØTEX NØRREBRO', -2500, 'groceries'],
    ['DK', 'HUSLEJE DECEMBER', -900000, 'housing'],
    ['FI', 'K-CITYMARKET ITIS', -6100, 'groceries'],
    ['FI', 'HSL MOBIILI', -300, 'transport'],
    ['NO', 'REMA 1000 GRUNERLOKKA', -3900, 'groceries'],
    ['NO', 'LØNN DESEMBER', 4500000, 'salary'],
  ] as const)('%s: %s → %s', (country, desc, amount, expected) => {
    expect(categoryIn(country)(desc, amount)).toBe(expected);
  });

  it('international brands work in any country', () => {
    for (const country of [null, 'DE', 'SE'] as const) {
      const of = categoryIn(country);
      expect(of('NETFLIX.COM', -1399)).toBe('subscriptions');
      expect(of('LIDL SAGT DANKE', -2000)).toBe('groceries');
      expect(of('RYANAIR DAC', -8000)).toBe('travel');
      expect(of('UBER *EATS', -1500)).toBe('restaurants');
      expect(of('AMZN MKTP DE', -2999)).toBe('shopping');
    }
  });

  it.each([
    [null, 'TRANSACTION 12345', -1000],
    ['ES', 'COLEGIO SAN JOSE', -1000],
    ['NL', 'BEN DE VRIES', -1000],
    ['DE', 'GUTSCHRIFT ENTGELT', 1000], // a refund of a fee isn't salary
    ['FI', 'MAKSU KAUPALLE', -1000],
  ] as const)('%s: leaves "%s" alone', (country, desc, amount) => {
    expect(categoryIn(country)(desc, amount)).toBeNull();
  });

  it('Poland: Google Play is a subscription, not the Play mobile network', () => {
    expect(categoryIn('PL')('GOOGLE PLAY', -999)).toBe('subscriptions');
  });

  it('only Spain gets Bizum', () => {
    for (const c of RULE_COUNTRIES) expect(rulesFor(c).some((r) => r.category === 'bizum'), c).toBe(c === 'ES');
  });
});

describe('ruleCountry', () => {
  it('uses the OS region, else the language, else none', () => {
    expect(ruleCountry(['de-AT', 'de'])).toBe('AT');
    expect(ruleCountry(['en-GB'])).toBe('GB');
    expect(ruleCountry(['fr_BE'])).toBe('BE');
    expect(ruleCountry(['es-MX'])).toBe('ES');
    expect(ruleCountry(['en-US', 'it-IT'])).toBe('IT');
    expect(ruleCountry(['en-US'])).toBeNull();
    expect(ruleCountry(['', 'garbage!'])).toBeNull();
  });
});
