import { useEffect, useState } from 'react';
import type { AppInfo } from '../../../shared/ipc.ts';
import { i18n, setLanguage } from '../../../shared/i18n/i18n.ts';
import { formatLocale, resolveLanguage, type Language, type LanguageSetting } from '../../../shared/i18n/languages.ts';
import { api, useApi } from './api.ts';
import { setFormatLocale } from './format.ts';

/** Points i18next and the formatters at the language the setting resolves to. */
export async function applyLocale(setting: LanguageSetting, info: Pick<AppInfo, 'systemLanguages' | 'systemLocale'>): Promise<Language> {
  const language = resolveLanguage(setting, info.systemLanguages);
  // The regional format first (it's what the OS uses for numbers), then the preferred languages.
  const locale = formatLocale(language, [info.systemLocale, ...info.systemLanguages]);
  setFormatLocale(locale);
  document.documentElement.lang = language;
  await setLanguage(language, locale);
  return language;
}

/** Before the first render, so nothing shows in the wrong language. */
export async function initLocale(): Promise<void> {
  try {
    const [info, settings] = await Promise.all([api['app:info'](), api['settings:get']()]);
    await applyLocale(settings.language, info);
  } catch {
    // Main unreachable: the app shows its own error; English is fine for that.
  }
}

/**
 * Follows the language setting. Returns the language in use, so the app can remount its pages
 * (the formatters aren't React state) when it changes.
 */
export function useLocaleSync(): string {
  const settings = useApi('settings:get', []);
  const info = useApi('app:info', [], { staleTime: Infinity });
  const [language, setLang] = useState(i18n.language);
  const setting = settings.data?.language;
  useEffect(() => {
    if (!setting || !info.data) return;
    let live = true;
    void applyLocale(setting, info.data).then((l) => live && setLang(l));
    return () => {
      live = false;
    };
  }, [setting, info.data]);
  return language;
}
