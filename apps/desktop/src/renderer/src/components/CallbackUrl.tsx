import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_CALLBACK_URL, isValidCallbackUrl } from '../../../shared/callback-url.ts';
import { useApi, useApiMutation } from '../lib/api.ts';
import { Button, InlineError } from './ui.tsx';

/**
 * The bank callback URL, for people who host the callback page themselves. It must match a
 * redirect URL registered on their Enable Banking application.
 */
export function CallbackUrlEditor({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const settings = useApi('settings:get', []);
  const update = useApiMutation('settings:update');
  const current = settings.data?.callbackUrl ?? DEFAULT_CALLBACK_URL;
  const custom = !!settings.data?.callbackUrl;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  const valid = isValidCallbackUrl(trimmed);
  const save = (callbackUrl: string | null) => update.mutate([{ callbackUrl }], { onSuccess: () => setEditing(false) });

  if (!editing) {
    return (
      <div className={compact ? 'flex flex-col gap-1.5' : 'setrow'}>
        <div className="grow min-w-0">
          <div className="t">{t('callbackUrl.title')}</div>
          <p className="d num truncate" title={current}>
            {current}
            {!custom && <span className="ml-1.5 text-muted">({t('callbackUrl.default')})</span>}
          </p>
          <p className="d">{t('callbackUrl.hint')}</p>
        </div>
        <Button size={compact ? 'sm' : undefined} style={compact ? { alignSelf: 'flex-start' } : undefined} onClick={() => (setValue(current), setEditing(true))}>
          {t('callbackUrl.change')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 py-2">
      <label className="field">
        {t('callbackUrl.title')}
        <input className="input num" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://example.org/callback" spellCheck={false} autoFocus />
        <span className="text-xs font-medium" style={{ color: trimmed && !valid ? 'var(--danger)' : 'var(--muted)' }}>
          {trimmed && !valid ? t('callbackUrl.invalid') : t('callbackUrl.register')}
        </span>
      </label>
      <InlineError error={update.error} />
      <div className="flex justify-end gap-2">
        {custom && <Button variant="quiet" onClick={() => save(null)}>{t('callbackUrl.useDefault')}</Button>}
        <Button variant="quiet" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!valid || update.isPending} onClick={() => save(trimmed === DEFAULT_CALLBACK_URL ? null : trimmed)}>{t('common.save')}</Button>
      </div>
    </div>
  );
}
