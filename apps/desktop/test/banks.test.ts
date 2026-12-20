import { describe, expect, it } from 'vitest';
import type { BankOption } from '../src/shared/ipc.ts';
import { homeCountry, rankBanks } from '../src/renderer/src/lib/banks.ts';

const bank = (name: string, country: string): BankOption => ({ name, country, logo: null, maxConsentDays: null, beta: false });
const BANKS = [
  bank('Revolut', 'ES'), bank('Revolut', 'FR'), bank('Revolut', 'DE'),
  bank('ING', 'ES'), bank('ING', 'NL'), bank('ING', 'DE'),
  bank('CaixaBank', 'ES'), bank('Banco Sabadell', 'ES'), bank('Abanca', 'ES'),
  bank('BNP Paribas', 'FR'), bank('Crédit Agricole', 'FR'), bank('Boursorama', 'FR'),
  bank('Rabobank', 'NL'),
];
const compare = (a: string, b: string) => a.localeCompare(b, 'en');
const show = (list: BankOption[]) => list.map((b) => `${b.name}·${b.country}`);
const countries = new Set(BANKS.map((b) => b.country));

describe('homeCountry', () => {
  it('uses the OS region when Enable Banking covers it', () => {
    expect(homeCountry('fr-BE', 'fr', new Set(['BE', 'FR']))).toBe('BE');
    expect(homeCountry('es_ES', 'en', countries)).toBe('ES');
  });
  it("falls back to the language's country, else none", () => {
    expect(homeCountry('es-MX', 'es', countries)).toBe('ES');
    expect(homeCountry('en-US', 'en', countries)).toBeNull();
    expect(homeCountry('', 'fr', countries)).toBe('FR');
    expect(homeCountry('not a locale!', 'en', countries)).toBeNull();
  });
});

describe('rankBanks', () => {
  it('starts with the popular banks of the home country, then the rest of it', () => {
    expect(show(rankBanks(BANKS, '', 'ES', compare))).toEqual(['Revolut·ES', 'ING·ES', 'CaixaBank·ES', 'Abanca·ES', 'Banco Sabadell·ES']);
    expect(show(rankBanks(BANKS, '', 'FR', compare))).toEqual(['Revolut·FR', 'BNP Paribas·FR', 'Crédit Agricole·FR', 'Boursorama·FR']);
  });
  it('without a home country, lists each popular bank once', () => {
    expect(show(rankBanks(BANKS, '', null, compare))).toEqual(['Revolut·DE', 'ING·DE', 'BNP Paribas·FR', 'CaixaBank·ES', 'Crédit Agricole·FR', 'Rabobank·NL']);
  });
  it('searches every country, home first, ignoring accents and case', () => {
    expect(show(rankBanks(BANKS, 'ing', 'NL', compare))).toEqual(['ING·NL', 'ING·DE', 'ING·ES']);
    expect(show(rankBanks(BANKS, 'credit agri', 'ES', compare))).toEqual(['Crédit Agricole·FR']);
    expect(rankBanks(BANKS, 'zzz', 'ES', compare)).toEqual([]);
  });
});
