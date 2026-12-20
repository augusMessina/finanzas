import { Check, ChevronDown, Globe } from 'lucide-react';
import { DropdownMenu as M } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_NAMES, LANGUAGES, resolveLanguage, type LanguageSetting } from '../../../shared/i18n/languages.ts';
import { useApi, useApiMutation } from '../lib/api.ts';

/**
 * The app language as a dropdown. `compact` is the welcome screen's: a small button with the
 * language in use and no "System" entry (the first run already starts in the system language).
 */
export function LanguageSelect({ compact = false, labelledBy }: { compact?: boolean; labelledBy?: string }) {
  const { t } = useTranslation();
  const settings = useApi('settings:get', []);
  const info = useApi('app:info', [], { staleTime: Infinity });
  const update = useApiMutation('settings:update');
  const setting = settings.data?.language ?? 'system';
  const inUse = resolveLanguage(setting, info.data?.systemLanguages ?? []);
  const systemName = LANGUAGE_NAMES[resolveLanguage('system', info.data?.systemLanguages ?? [])];
  const label = (v: LanguageSetting) => (v === 'system' ? t('appearance.language.system', { language: systemName }) : LANGUAGE_NAMES[v]);
  const value: LanguageSetting = compact ? inUse : setting;
  // Each language in itself, so it can be found from any other.
  const options: LanguageSetting[] = compact ? [...LANGUAGES] : ['system', ...LANGUAGES];

  return (
    <M.Root>
      <M.Trigger asChild>
        {compact ? (
          <button type="button" className="btn sm" aria-label={`${t('appearance.language.title')}: ${LANGUAGE_NAMES[inUse]}`}>
            <Globe size={16} aria-hidden="true" />
            {LANGUAGE_NAMES[inUse]}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="input flex w-[260px] flex-none items-center justify-between gap-2.5 text-left font-bold" aria-labelledby={labelledBy ? `${labelledBy} lang-value` : undefined}>
            <span id="lang-value">{label(setting)}</span>
            <ChevronDown size={16} className="text-muted" aria-hidden="true" />
          </button>
        )}
      </M.Trigger>
      <M.Portal>
        <M.Content className="pop flex flex-col gap-0.5 p-1.5" style={{ width: compact ? 220 : 260 }} align={compact ? 'end' : 'start'} sideOffset={6}>
          <M.RadioGroup value={value} onValueChange={(v) => v !== value && update.mutate([{ language: v as LanguageSetting }])}>
            {options.map((o) => (
              <M.RadioItem key={o} value={o} lang={o === 'system' ? undefined : o} className="opt justify-between">
                {label(o)}
                <M.ItemIndicator><Check size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" /></M.ItemIndicator>
              </M.RadioItem>
            ))}
          </M.RadioGroup>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
