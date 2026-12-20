/**
 * Which language the app speaks and which locale it formats numbers and dates with.
 * Plain functions with no Electron or i18next imports, shared by main and the renderer.
 */

export const LANGUAGES = ['en', 'es', 'fr'] as const;
export type Language = (typeof LANGUAGES)[number];
/** The user's choice in Settings → Appearance; "system" follows the OS. */
export type LanguageSetting = 'system' | Language;

export const FALLBACK_LANGUAGE: Language = 'en';

/** Each language's name in itself, as shown in the picker. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', es: 'Español', fr: 'Français' };

/** Region used for formatting when the OS region doesn't speak the chosen language (amounts are in euros). */
const DEFAULT_REGION: Record<Language, string> = { en: 'en-IE', es: 'es-ES', fr: 'fr-FR' };

const baseLanguage = (tag: string) => tag.toLowerCase().split(/[-_]/)[0] ?? '';

function isLanguage(s: string): s is Language {
  return (LANGUAGES as readonly string[]).includes(s);
}

/** The first of the OS's preferred languages that the app has, else English. */
export function resolveLanguage(setting: LanguageSetting | undefined, systemLanguages: readonly string[]): Language {
  if (setting && setting !== 'system') return setting;
  for (const tag of systemLanguages) {
    const base = baseLanguage(tag);
    if (isLanguage(base)) return base;
  }
  return FALLBACK_LANGUAGE;
}

/**
 * BCP 47 tag for Intl formatting: the OS region when it matches the language (fr-BE, es-MX,
 * en-US), otherwise the language's default region. So an English UI on a Spanish system shows
 * "€1,680.00", not a mix.
 */
export function formatLocale(language: Language, systemLocales: readonly string[]): string {
  for (const tag of systemLocales) {
    if (baseLanguage(tag) !== language) continue;
    try {
      const [canonical] = Intl.getCanonicalLocales(tag.replace(/_/g, '-').split('.')[0]);
      if (canonical && canonical.includes('-')) return canonical;
    } catch {
      // Not a valid tag (e.g. "C" or "POSIX"): try the next one.
    }
  }
  return DEFAULT_REGION[language];
}
