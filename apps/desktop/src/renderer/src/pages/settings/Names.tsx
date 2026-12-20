import { Landmark, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorBox, IconButton, InlineError } from '../../components/ui.tsx';
import { useApi, useApiMutation } from '../../lib/api.ts';

const formatIban = (iban: string) => iban.replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();

export function Names() {
  const { t } = useTranslation();
  return (
    <div className="flex max-w-[880px] flex-col gap-4">
      <p className="m-0 text-sm text-muted" style={{ lineHeight: 1.55 }}>
        {t('settings.names.intro')}
      </p>
      <OwnIbans />
      <OwnerNames />
    </div>
  );
}

function OwnIbans() {
  const { t } = useTranslation();
  const list = useApi('ownIbans:list', []);
  const add = useApiMutation('ownIbans:add');
  const remove = useApiMutation('ownIbans:remove');
  const [iban, setIban] = useState('');
  const [label, setLabel] = useState('');
  const clean = iban.replace(/\s/g, '').toUpperCase();
  const valid = /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(clean);

  return (
    <section className="card" aria-labelledby="ib-t">
      <h2 id="ib-t" className="h2">{t('settings.names.ibansTitle')}</h2>
      <p className="m-0 mt-0.5 mb-1 text-[13px] text-muted">{t('settings.names.ibansHint')}</p>
      <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
      {list.data?.map((o) => (
        <div key={o.iban} className="setrow">
          <span className="cat-ic sm bg-panel2 text-muted" aria-hidden="true"><Landmark size={14} /></span>
          <div className="grow">
            <div className="t">{o.label ?? t('settings.names.unnamed')}</div>
            <p className="d num">{formatIban(o.iban)}</p>
          </div>
          <IconButton label={t('settings.names.deleteOf', { name: o.label ?? o.iban })} onClick={() => remove.mutate([o.iban])}><Trash2 size={18} /></IconButton>
        </div>
      ))}
      <form
        className="setrow"
        style={{ alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) add.mutate([clean, label.trim() || undefined], { onSuccess: () => (setIban(''), setLabel('')) });
        }}
      >
        <label className="field" style={{ flex: 1.4 }}>IBAN<input className="input num" value={iban} onChange={(e) => setIban(e.target.value)} placeholder={t('settings.names.ibanPlaceholder')} /></label>
        <label className="field" style={{ flex: 1 }}>{t('accounts.name')}<input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('settings.names.labelPlaceholder')} maxLength={60} /></label>
        <Button type="submit" style={{ height: 40 }} disabled={!valid || add.isPending}>{t('common.add')}</Button>
      </form>
      <InlineError error={add.error ?? remove.error} />
    </section>
  );
}

function OwnerNames() {
  const { t } = useTranslation();
  const names = useApi('ownerNames:get', []);
  const set = useApiMutation('ownerNames:set');
  const [draft, setDraft] = useState('');
  const configured = names.data?.configured ?? [];
  const detected = (names.data?.detected ?? []).filter((n) => !configured.includes(n));
  const save = (list: string[]) => set.mutate([[...new Set(list.map((n) => n.trim()).filter(Boolean))]]);

  return (
    <section className="card" aria-labelledby="nm-t">
      <h2 id="nm-t" className="h2">{t('settings.names.namesTitle')}</h2>
      <p className="m-0 mt-0.5 mb-3.5 text-[13px] text-muted">{t('settings.names.namesHint')}</p>
      <ErrorBox error={names.error} onRetry={() => void names.refetch()} />
      <div className="flex flex-wrap items-center gap-2">
        {detected.map((n) => (
          <span key={n} className="nchip" title={t('settings.names.fromBankTitle')} style={{ paddingRight: 14 }}>
            {n}
            <span className="font-semibold text-muted">· {t('settings.names.fromBank')}</span>
          </span>
        ))}
        {configured.map((n) => (
          <span key={n} className="nchip">
            {n}
            <IconButton label={t('settings.names.removeOf', { name: n })} style={{ width: 24, height: 24 }} onClick={() => save(configured.filter((x) => x !== n))}><X size={14} /></IconButton>
          </span>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) save([...configured, draft.toUpperCase()]);
            setDraft('');
          }}
        >
          <input className="input" style={{ width: 220, height: 34, borderRadius: 999 }} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('settings.names.addVariant')} aria-label={t('settings.names.addVariantLabel')} maxLength={100} />
        </form>
      </div>
      <InlineError error={set.error} />
    </section>
  );
}
