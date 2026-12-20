/**
 * The i18next instance for the renderer (and, later, main). en.json is the source of truth:
 * its shape types `t()` keys, and a test checks es.json and fr.json have exactly the same keys.
 */
import { decodeMessage } from '@finanzas/core/coded';
import i18next from 'i18next';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import { FALLBACK_LANGUAGE, type Language } from './languages.ts';

export const resources = { en: { translation: en }, es: { translation: es }, fr: { translation: fr } } as const;

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}

export const i18n = i18next.createInstance();

void i18n.init({
  resources,
  lng: FALLBACK_LANGUAGE,
  fallbackLng: FALLBACK_LANGUAGE,
  // React escapes on its own; main only puts strings in native dialogs.
  interpolation: { escapeValue: false },
  initAsync: false,
});

let numberFormat = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 0 });
/** `{{count, num}}` in a string: the count with the locale's digit grouping ("1,234", "1 234"). */
i18n.services.formatter?.add('num', (value: number) => numberFormat.format(value));

/**
 * A message from core or main for the user: translates coded() messages (see core's
 * util/coded.ts), returns anything else (e.g. a bank's own error text) as it is.
 */
export function localize(text: string): string {
  const m = decodeMessage(text);
  // Keys come from core at runtime, so they aren't checked against the resources' type here;
  // a test checks every key core uses exists.
  return m ? String((i18n.t as unknown as (key: string, params?: object) => string)(m.key, m.params)) : text;
}

/** `locale` is the formatting locale (see formatLocale()), for numbers inside translated strings. */
export async function setLanguage(language: Language, locale?: string): Promise<void> {
  if (locale) numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  if (i18n.language !== language) await i18n.changeLanguage(language);
}
