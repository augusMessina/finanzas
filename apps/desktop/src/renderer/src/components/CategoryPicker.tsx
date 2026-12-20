import type { Category, TransactionRow } from '@finanzas/core';
import { Check as CheckIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useApi, useApiMutation } from '../lib/api.ts';
import { CatDot, CatIcon } from '../lib/categories.tsx';
import { ruleLead } from '../lib/rules.ts';
import { Button, Check, InlineError, Popover, SearchInput } from './ui.tsx';

/** The category chip in Movimientos; opens the recategorize popover with the rule suggestion. */
export function CategoryPicker({ t: tx, categories }: { t: TransactionRow; categories: Category[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const current = tx.categoryId ? categories.find((c) => c.id === tx.categoryId) : null;
  const trigger = (
    <button type="button" className={`cbadge ${current ? '' : 'none'}`} aria-haspopup="dialog">
      {current && <CatDot cat={current} />}
      <span className="truncate">{current?.name ?? t('categories.uncategorized')}</span>
    </button>
  );
  return (
    <Popover trigger={trigger} open={open} onOpenChange={setOpen} width={380}>
      {open && <PickerBody tx={tx} categories={categories} onClose={() => setOpen(false)} />}
    </Popover>
  );
}

function PickerBody({ tx, categories, onClose }: { tx: TransactionRow; categories: Category[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(tx.categoryId);
  const [always, setAlways] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const setCategory = useApiMutation('transactions:setCategory');
  const categorizeAlways = useApiMutation('transactions:categorizeAlways');
  const suggestion = useApi('transactions:suggestRule', [tx.id], { staleTime: Infinity });
  const preview = useApi('rules:preview', [suggestion.data!, selected ?? undefined], { enabled: always && !!suggestion.data && selected != null });

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories.filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [categories, query]);
  const sel = categories.find((c) => c.id === selected) ?? null;
  const changed = selected !== tx.categoryId;
  const busy = setCategory.isPending || categorizeAlways.isPending;
  const others = preview.data ? Math.max(0, preview.data.wouldChange - (changed ? 1 : 0)) : 0;

  const save = async () => {
    setError(null);
    try {
      if (selected != null && always && suggestion.data) await categorizeAlways.mutateAsync([tx.id, selected, suggestion.data]);
      else if (changed) await setCategory.mutateAsync([tx.id, selected]);
      onClose();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <SearchInput inset placeholder={t('picker.search')} aria-label={t('picker.search')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      <div className="scroll-list -mr-[11px] flex max-h-[220px] shrink-0 flex-col gap-0.5 pr-px" role="listbox" aria-label={t('nav.categories')}>
        {list.map((c) => (
          <button key={c.id} type="button" role="option" aria-selected={c.id === selected} className={`opt ${c.id === selected ? 'sel' : ''}`} onClick={() => setSelected(c.id)}>
            <CatIcon cat={c} size="sm" />
            <span className="flex-1">{c.name}</span>
            {c.id === selected && <CheckIcon size={18} style={{ color: 'var(--accent)' }} />}
          </button>
        ))}
        {!query && (
          <button type="button" role="option" aria-selected={selected == null} className={`opt ${selected == null ? 'sel' : ''}`} onClick={() => setSelected(null)}>
            <CatIcon cat={null} size="sm" />
            <span className="flex-1">{t('categories.uncategorized')}</span>
            {selected == null && <CheckIcon size={18} style={{ color: 'var(--accent)' }} />}
          </button>
        )}
        {list.length === 0 && <p className="m-0 px-2.5 py-2 text-[13px] text-muted">{t('picker.noMatch')}</p>}
      </div>
      {selected != null && !tx.isTransfer && (
        <>
          <hr className="hr" />
          <Check checked={always} onChange={setAlways}>{t('picker.always')}</Check>
          {always && suggestion.data && sel && (
            <div className="flex flex-col gap-1.5 rounded-xl bg-panel2 p-3">
              <p className="m-0 leading-relaxed">
                {ruleLead(suggestion.data)} <strong>{t('common.quoted', { text: suggestion.data.pattern })}</strong> →{' '}
                <span className="cbadge" style={{ height: 24, cursor: 'default', background: 'var(--panel)' }}>
                  <CatDot cat={sel} />
                  {sel.name}
                </span>
              </p>
              {preview.data && (
                <p className="m-0 text-[13px] text-muted">
                  {others > 0 ? t('picker.alsoChanges', { count: others }) : t('picker.changesNoOthers')}
                </p>
              )}
              <Link className="link" to="/ajustes/reglas" onClick={onClose}>{t('picker.seeRules')}</Link>
            </div>
          )}
        </>
      )}
      <InlineError error={error ?? suggestion.error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={busy || (!changed && !(always && selected != null))} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </div>
    </>
  );
}
