import type { Category } from '@finanzas/core';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Confirm, ErrorBox, InlineError, Seg, Skel } from '../../components/ui.tsx';
import { useApi, useApiMutation } from '../../lib/api.ts';
import { CATEGORY_ICONS, CatIcon, iconFor, SWATCHES, tint, type IconKey } from '../../lib/categories.tsx';

type Kind = 'expense' | 'income' | 'other' | 'neutral';
const KINDS = ['expense', 'income', 'other', 'neutral'] as const satisfies readonly Kind[];
interface Draft {
  name: string;
  kind: Kind;
  color: string;
  icon: string;
}

export function CategoriesEditor() {
  const { t } = useTranslation();
  const categories = useApi('categories:list', []);
  const [selected, setSelected] = useState<number | 'new' | null>(null);
  const list = categories.data ?? [];
  const current = selected === 'new' ? null : (list.find((c) => c.id === selected) ?? list[0] ?? null);

  return (
    <div className="grid items-start gap-6" style={{ gridTemplateColumns: 'minmax(0, 1fr) 340px' }}>
      <section className="card" aria-labelledby="c-t">
        <div className="flex items-start justify-between gap-4">
          <h2 id="c-t" className="h2">{t('nav.categories')}</h2>
          <Button variant="primary" onClick={() => setSelected('new')}><Plus size={18} />{t('settings.categories.new')}</Button>
        </div>
        <ErrorBox error={categories.error} onRetry={() => void categories.refetch()} />
        {categories.isLoading && <div className="mt-4 grid grid-cols-2 gap-3">{Array.from({ length: 10 }, (_, i) => <Skel key={i} h={34} r={10} />)}</div>}
        {KINDS.map((kind) => {
          const items = list.filter((c) => c.kind === kind);
          if (!items.length) return null;
          return (
            <div key={kind}>
              <h3 className="mt-[18px] mb-1.5 text-[13px] font-bold text-muted">{t(`settings.categories.group.${kind}`)}</h3>
              <div className="grid grid-cols-2 gap-x-5">
                {items.map((c) => (
                  <button key={c.id} type="button" className={`crow ${current?.id === c.id && selected !== 'new' ? 'sel' : ''}`} onClick={() => setSelected(c.id)}>
                    <CatIcon cat={c} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>
      {(current || selected === 'new') && <Editor key={selected === 'new' ? 'new' : current!.id} category={selected === 'new' ? null : current} onSaved={(id) => setSelected(id)} onDeleted={() => setSelected(null)} />}
    </div>
  );
}

function Editor({ category, onSaved, onDeleted }: { category: Category | null; onSaved: (id: number) => void; onDeleted: () => void }) {
  const { t } = useTranslation();
  const [d, setD] = useState<Draft>({ name: category?.name ?? '', kind: (category?.kind as Kind) ?? 'expense', color: category?.color ?? SWATCHES[0]!, icon: category?.icon ?? 'ellipsis' });
  useEffect(() => setD({ name: category?.name ?? '', kind: (category?.kind as Kind) ?? 'expense', color: category?.color ?? SWATCHES[0]!, icon: category?.icon ?? 'ellipsis' }), [category]);
  const create = useApiMutation('categories:create');
  const update = useApiMutation('categories:update');
  const del = useApiMutation('categories:delete');
  const [deleting, setDeleting] = useState(false);
  const usage = useApi('transactions:list', [{ categoryIds: category ? [category.id] : [], limit: 1 }], { enabled: !!category });
  const rules = useApi('rules:list', []);
  const ruleCount = category ? (rules.data ?? []).filter((r) => r.categoryId === category.id).length : 0;
  const Icon = iconFor(d.icon);
  const dirty = !category || d.name !== category.name || d.kind !== category.kind || d.color !== category.color || d.icon !== category.icon;

  const save = () => {
    const body = { ...d, name: d.name.trim() };
    if (category) update.mutate([category.id, body], { onSuccess: () => onSaved(category.id) });
    else create.mutate([body], { onSuccess: (list) => onSaved(list.find((c) => c.name === body.name)?.id ?? list[0]!.id) });
  };
  const consequences = usage.data && `${usage.data.total ? t('settings.categories.deleteMoves', { count: usage.data.total }) : t('settings.categories.deleteNoMoves')}${ruleCount ? ` ${t('settings.categories.deleteRules', { count: ruleCount })}` : ''}`;

  return (
    <aside className="card flex flex-col gap-[18px]" aria-labelledby="e-t">
      <div className="flex items-center gap-2.5">
        <span className="cat-ic" style={{ background: tint(d.color), color: d.color }} aria-hidden="true"><Icon size={18} /></span>
        <h2 id="e-t" className="h2 flex-1">{category ? t('settings.categories.edit') : t('settings.categories.new')}</h2>
      </div>
      <label className="field">{t('accounts.name')}<input className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={60} autoFocus={!category} /></label>
      <div className="field">
        <span>{t('categoriesPage.type')}</span>
        <div className="self-start">
          <Seg<Kind> label={t('settings.categories.kindLabel')} value={d.kind} onChange={(kind) => setD({ ...d, kind })} options={KINDS.map((k) => ({ value: k, label: t(`settings.categories.kind.${k}`) }))} />
        </div>
        <span className="text-xs font-medium text-muted">{t(`settings.categories.kindHint.${d.kind}`)}</span>
      </div>
      <div className="field">
        <span>{t('settings.categories.color')}</span>
        <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(8, 28px)' }}>
          {SWATCHES.map((c) => (
            <button key={c} type="button" className="h-7 w-7 rounded-full border-0 p-0" style={{ background: c, boxShadow: c.toLowerCase() === d.color.toLowerCase() ? '0 0 0 2px var(--panel), 0 0 0 4px var(--text)' : undefined }} aria-label={t('settings.categories.colorOf', { color: c })} aria-pressed={c.toLowerCase() === d.color.toLowerCase()} onClick={() => setD({ ...d, color: c })} />
          ))}
        </div>
      </div>
      <div className="field">
        <span>{t('settings.categories.icon')}</span>
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(6, 40px)' }}>
          {(Object.keys(CATEGORY_ICONS) as IconKey[]).map((key) => {
            const I = CATEGORY_ICONS[key];
            const label = t(`icons.${key}`);
            const sel = key === d.icon;
            return (
              <button key={key} type="button" className="grid h-10 w-10 place-items-center rounded-xl border-0" aria-label={label} title={label} aria-pressed={sel} onClick={() => setD({ ...d, icon: key })} style={sel ? { background: tint(d.color), color: d.color, boxShadow: `inset 0 0 0 1.5px ${d.color}` } : { background: 'var(--panel2)', color: 'var(--muted)' }}>
                <I size={18} />
              </button>
            );
          })}
        </div>
      </div>
      <hr className="hr" />
      <InlineError error={create.error ?? update.error ?? del.error} />
      <div className="flex flex-col gap-1">
        <div className="flex justify-between gap-2">
          {category ? <Button variant="danger" style={{ marginLeft: -12, paddingInline: 12 }} onClick={() => setDeleting(true)}>{t('common.delete')}</Button> : <span />}
          <Button variant="primary" disabled={!d.name.trim() || !dirty || create.isPending || update.isPending} onClick={save}>{category ? t('common.save') : t('settings.categories.create')}</Button>
        </div>
        {category && consequences && <p className="m-0 text-xs text-muted">{consequences}</p>}
        {category && (
          <Confirm open={deleting} onOpenChange={setDeleting} title={t('common.deleteTitle', { name: category.name })} action={t('common.delete')} onConfirm={() => del.mutate([category.id], { onSuccess: onDeleted })}>
            {consequences}
          </Confirm>
        )}
      </div>
    </aside>
  );
}
