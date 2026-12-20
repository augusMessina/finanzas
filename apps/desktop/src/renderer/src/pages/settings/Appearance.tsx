import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Theme } from '../../../../shared/ipc.ts';
import { LanguageSelect } from '../../components/LanguageSelect.tsx';
import { InlineError } from '../../components/ui.tsx';
import { formatLocaleInUse, money } from '../../lib/format.ts';
import { useApi, useApiMutation } from '../../lib/api.ts';

const LIGHT = { bg: '#F2F4F8', panel: '#FFFFFF', line: '#DFE3EC', accent: '#3D5AFE' };
const DARK = { bg: '#0D1220', panel: '#151B2B', line: '#283149', accent: '#7B93FF' };

function Preview({ side, main }: { side: typeof LIGHT; main: typeof LIGHT }) {
  return (
    <span className="flex h-[120px] overflow-hidden rounded-xl" aria-hidden="true">
      <span className="flex w-[28%] flex-col gap-1.5 px-2 py-2.5" style={{ background: side.bg }}>
        <i className="block h-2 w-[70%] rounded" style={{ background: side.accent }} />
        <i className="block h-1.5 rounded" style={{ background: side.line }} />
        <i className="block h-1.5 rounded" style={{ background: side.line }} />
      </span>
      <span className="flex flex-1 flex-col gap-2 p-2.5" style={{ background: main.bg }}>
        <i className="block h-[22px] w-[55%] rounded" style={{ background: main.panel }} />
        <i className="block flex-1 rounded" style={{ background: main.panel }} />
      </span>
    </span>
  );
}

export function Appearance() {
  const { t } = useTranslation();
  const settings = useApi('settings:get', []);
  const update = useApiMutation('settings:update');
  const theme = settings.data?.theme ?? 'system';
  const themes: { value: Theme; label: string; preview: React.ReactNode }[] = [
    { value: 'system', label: t('appearance.theme.system'), preview: <Preview side={LIGHT} main={DARK} /> },
    { value: 'light', label: t('appearance.theme.light'), preview: <Preview side={LIGHT} main={LIGHT} /> },
    { value: 'dark', label: t('appearance.theme.dark'), preview: <Preview side={DARK} main={DARK} /> },
  ];
  return (
    <>
      <section className="card max-w-[880px]" aria-labelledby="ap-t">
        <h2 id="ap-t" className="h2 mb-4">{t('appearance.theme.title')}</h2>
        <div role="group" aria-labelledby="ap-t" className="grid grid-cols-3 gap-4">
          {themes.map((o) => {
            const on = o.value === theme;
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() => update.mutate([{ theme: o.value }])}
                className="flex flex-col gap-2.5 rounded-[18px] border-0 bg-panel2 px-2.5 pt-2.5 pb-3.5 text-left text-sm font-bold"
                style={on ? { boxShadow: 'inset 0 0 0 2px var(--accent)' } : undefined}
              >
                {o.preview}
                <span className="flex items-center justify-between">
                  {o.label}
                  {on && <Check size={18} style={{ color: 'var(--accent)' }} />}
                </span>
              </button>
            );
          })}
        </div>
        <InlineError error={update.error} />
      </section>
      <section className="card max-w-[880px]" aria-labelledby="ap-l">
        <h2 id="ap-l" className="h2 mb-4">{t('appearance.language.title')}</h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <LanguageSelect labelledBy="ap-l" />
          {/* What the choice changes beyond the words: how amounts and dates are written. */}
          <span className="flex min-w-0 items-baseline gap-3" aria-live="polite">
            <span className="num text-lg font-extrabold" style={{ letterSpacing: '-0.02em' }}>{money(168000)}</span>
            <span className="font-semibold text-muted">{new Intl.DateTimeFormat(formatLocaleInUse(), { dateStyle: 'full' }).format(new Date())}</span>
          </span>
        </div>
      </section>
    </>
  );
}
