import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApi, useApiMutation } from '../lib/api.ts';
import { Button, Confirm, InlineError } from './ui.tsx';

/** The user's own EODHD key, for automatic investment prices. */
export function PriceKeySettings() {
  const { t } = useTranslation();
  const status = useApi('prices:status', []);
  const save = useApiMutation('prices:setKey');
  const clear = useApiMutation('prices:clearKey');
  const [key, setKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const s = status.data;
  const stop = () => (setKey(''), setEditing(false), save.reset());
  return (
    <section className="card" aria-labelledby="pk-t">
      <h2 id="pk-t" className="h2">{t('settings.prices.title')}</h2>
      <div className="setrow">
        <div className="grow">
          <div className="t">{t('settings.prices.source')}</div>
          <p className="d">{t('settings.prices.body')} <a className="link" href="https://eodhd.com/register" target="_blank" rel="noreferrer">{t('settings.prices.signUp')}</a></p>
        </div>
      </div>
      {s?.configured && !editing ? (
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.prices.key')}</div>
            <p className="d num">{s.maskedKey}</p>
            <p className="d" style={s.fromEnv || s.strongEncryption ? undefined : { color: 'var(--warn)', fontWeight: 600 }}>
              {s.fromEnv ? t('settings.prices.fromEnv', { variable: 'EODHD_API_KEY' }) : s.strongEncryption ? t('settings.data.encrypted') : t('settings.data.weakEncryption')}
            </p>
          </div>
          {s.fromEnv ? <span className="badge">{t('settings.prices.readOnly')}</span> : (
            <>
              <Button variant="quiet" disabled={clear.isPending} onClick={() => setRemoving(true)}>{t('settings.prices.remove')}</Button>
              <Button onClick={() => setEditing(true)}>{t('settings.prices.change')}</Button>
            </>
          )}
        </div>
      ) : s ? (
        <form
          className="flex items-end gap-2 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate([key.trim()], { onSuccess: stop });
          }}
        >
          <label className="field flex-1">{t('settings.prices.key')}<input className="input num" type="password" autoComplete="off" aria-invalid={!!save.error} value={key} onChange={(e) => (setKey(e.target.value), save.error && save.reset())} autoFocus={editing} /></label>
          {editing && <Button variant="quiet" style={{ height: 40 }} disabled={save.isPending} onClick={stop}>{t('common.cancel')}</Button>}
          <Button variant="primary" type="submit" style={{ height: 40 }} disabled={key.trim().length < 5 || save.isPending}>
            {save.isPending && <span className="spin" aria-hidden="true" />}
            {t('common.save')}
          </Button>
        </form>
      ) : null}
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('settings.prices.confirmTitle')}
        action={t('settings.prices.remove')}
        onConfirm={() => clear.mutate([], { onSuccess: () => toast.success(t('settings.prices.removed'), { description: t('settings.prices.removedBody') }) })}
      >
        {t('settings.prices.confirmRemove')}
      </Confirm>
      <InlineError error={save.error ?? clear.error ?? status.error} />
    </section>
  );
}
