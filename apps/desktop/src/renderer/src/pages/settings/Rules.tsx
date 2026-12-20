import type { Category, RuleSpec, RuleWithCategory } from '@finanzas/core';
import { ArrowRight, GripVertical, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button, Dialog, Empty, ErrorBox, InlineError, Menu, Skel, Switch } from '../../components/ui.tsx';
import { useApi, useApiMutation } from '../../lib/api.ts';
import { CatDot, CatIcon } from '../../lib/categories.tsx';
import { directionLabel, fieldLabel, patternText, RULE_FIELDS, ruleLead } from '../../lib/rules.ts';

const MATCH_TYPES = ['contains', 'equals', 'regex'] as const satisfies readonly RuleSpec['matchType'][];

export function Rules() {
  const { t } = useTranslation();
  const rules = useApi('rules:list', []);
  const categories = useApi('categories:list', []);
  const reorder = useApiMutation('rules:reorder');
  const update = useApiMutation('rules:update');
  const del = useApiMutation('rules:delete');
  const reapply = useApiMutation('rules:reapply');
  const [editing, setEditing] = useState<RuleWithCategory | 'new' | null>(null);
  // Reordering uses pointer events from the grip handle, not native HTML5 drag and drop: on Linux/X11
  // a native drag started by an ordinary click swallowed the click and froze the window for seconds.
  const [dragId, setDragId] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const list = rules.data ?? [];
  const cats = new Map((categories.data ?? []).map((c) => [c.id, c]));
  const move = (id: number, to: number) => {
    const ids = list.map((r) => r.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, id);
    reorder.mutate([ids]);
  };

  return (
    <section className="card" aria-labelledby="r-t">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="r-t" className="h2">{t('settings.nav.rules')}</h2>
          <p className="m-0 mt-0.5 text-[13px] text-muted">{t('settings.rules.intro')}</p>
        </div>
        <div className="flex gap-2">
          <Button
            disabled={reapply.isPending}
            onClick={() =>
              reapply.mutate([], {
                onSuccess: (r) => void toast.success(t('settings.rules.applied'), { description: r.changed ? t('settings.rules.changed', { count: r.changed }) : t('settings.rules.noneChanged') }),
              })
            }
          >
            {reapply.isPending && <span className="spin" aria-hidden="true" />}
            {t('settings.rules.reapply')}
          </Button>
          <Button variant="primary" onClick={() => setEditing('new')}><Plus size={18} />{t('settings.rules.new')}</Button>
        </div>
      </div>
      <ErrorBox error={rules.error ?? reorder.error ?? update.error ?? del.error} onRetry={() => void rules.refetch()} />
      {rules.isLoading && Array.from({ length: 6 }, (_, i) => <Skel key={i} h={40} r={10} style={{ margin: '8px 0' }} />)}
      {rules.data && list.length === 0 && (
        <Empty title={t('settings.rules.emptyTitle')}>{t('settings.rules.emptyBody')}</Empty>
      )}
      {list.map((r, i) => {
        const cat = cats.get(r.categoryId);
        return (
          <div
            key={r.id}
            data-rule-index={i}
            className={`rule ${r.enabled ? '' : 'off'}`}
            style={{ opacity: dragId === r.id ? 0.4 : 1, boxShadow: dragId != null && overIndex === i && dragId !== r.id ? 'inset 0 2px 0 var(--accent)' : undefined }}
          >
            <span
              className="grid cursor-grab touch-none place-items-center text-muted active:cursor-grabbing"
              aria-hidden="true"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  /* not an active pointer (e.g. synthetic event): moves still bubble here while over the grip */
                }
                setDragId(r.id);
                setOverIndex(i);
              }}
              onPointerMove={(e) => {
                if (dragId !== r.id) return;
                const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-rule-index]');
                if (row) setOverIndex(Number(row.dataset.ruleIndex));
              }}
              onPointerUp={() => {
                if (dragId === r.id && overIndex != null && overIndex !== i) move(r.id, overIndex);
                setDragId(null);
                setOverIndex(null);
              }}
              onPointerCancel={() => {
                setDragId(null);
                setOverIndex(null);
              }}
            >
              <GripVertical size={18} />
            </span>
            <span className="num text-right text-xs font-bold text-muted">{i + 1}</span>
            <button
              type="button"
              className="sentence flex min-w-0 cursor-pointer flex-col border-0 bg-transparent p-0 text-left text-inherit"
              title={r.matchType === 'regex' ? t('settings.rules.patternTitle', { pattern: r.pattern }) : t('settings.rules.edit')}
              aria-label={t('settings.rules.editN', { n: i + 1 })}
              onClick={() => setEditing(r)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-bold">{patternText(r as RuleSpec)}</span>
                <ArrowRight size={14} className="shrink-0 text-muted" aria-hidden="true" />
                <span className="cbadge shrink-0">
                  {cat && <CatDot cat={cat} />}
                  {r.categoryName}
                </span>
              </span>
              <span className="truncate text-xs font-semibold text-muted">
                {ruleLead(r as RuleSpec)}
                {r.direction ? ` · ${directionLabel(r.direction as 'in' | 'out')}` : ''}
              </span>
            </button>
            <span className="num text-right text-[13px] font-semibold text-muted">{t('common.transactions', { count: r.matchCount })}</span>
            <Switch checked={r.enabled} onChange={(v) => update.mutate([r.id, { enabled: v }])} label={t('settings.rules.enableN', { n: i + 1 })} />
            <Menu
              label={t('settings.rules.moreN', { n: i + 1 })}
              items={[
                { label: t('settings.rules.editShort'), onSelect: () => setEditing(r) },
                { label: t('settings.rules.up'), disabled: i === 0, onSelect: () => move(r.id, i - 1) },
                { label: t('settings.rules.down'), disabled: i === list.length - 1, onSelect: () => move(r.id, i + 1) },
                { label: t('common.delete'), danger: true, onSelect: () => del.mutate([r.id]) },
              ]}
            />
          </div>
        );
      })}
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} categories={categories.data ?? []} onClose={() => setEditing(null)} />}
    </section>
  );
}

function RuleDialog({ rule, categories, onClose }: { rule: RuleWithCategory | null; categories: Category[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [spec, setSpec] = useState<RuleSpec>({
    field: (rule?.field as RuleSpec['field']) ?? 'description',
    matchType: (rule?.matchType as RuleSpec['matchType']) ?? 'contains',
    pattern: rule?.pattern ?? '',
    direction: (rule?.direction as RuleSpec['direction']) ?? null,
  });
  const [categoryId, setCategoryId] = useState<number | null>(rule?.categoryId ?? null);
  const create = useApiMutation('rules:create');
  const update = useApiMutation('rules:update');
  const valid = spec.pattern.trim().length > 0 && categoryId != null;
  const preview = useApi('rules:preview', [{ ...spec, pattern: spec.pattern.trim() }, categoryId ?? undefined], { enabled: spec.pattern.trim().length > 1 });
  const cat = categories.find((c) => c.id === categoryId);

  const save = () => {
    if (!valid) return;
    const body = { ...spec, pattern: spec.pattern.trim(), categoryId: categoryId! };
    if (rule) update.mutate([rule.id, body], { onSuccess: onClose });
    else create.mutate([{ ...body, position: 'top' }], { onSuccess: onClose });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={rule ? t('settings.rules.edit') : t('settings.rules.new')} width={520}>
      <div className="grid grid-cols-2 gap-3">
        <label className="field">
          {t('settings.rules.if')}
          <select className="input" value={spec.field} onChange={(e) => setSpec({ ...spec, field: e.target.value as RuleSpec['field'] })}>
            {RULE_FIELDS.map((k) => <option key={k} value={k}>{fieldLabel(k)}</option>)}
          </select>
        </label>
        <label className="field">
          &nbsp;
          <select className="input" value={spec.matchType} onChange={(e) => setSpec({ ...spec, matchType: e.target.value as RuleSpec['matchType'] })}>
            {MATCH_TYPES.map((k) => <option key={k} value={k}>{t(`settings.rules.matchOption.${k}`)}</option>)}
          </select>
        </label>
      </div>
      <label className="field">
        {t('settings.rules.text')}
        <input className="input" value={spec.pattern} onChange={(e) => setSpec({ ...spec, pattern: e.target.value })} placeholder={t('settings.rules.textPlaceholder')} autoFocus />
        <span className="text-xs font-medium text-muted">{t('settings.rules.textHint')}</span>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="field">
          {t('settings.rules.appliesTo')}
          <select className="input" value={spec.direction ?? ''} onChange={(e) => setSpec({ ...spec, direction: (e.target.value || null) as RuleSpec['direction'] })}>
            <option value="">{t('transactions.noResults.bothDirections')}</option>
            <option value="out">{t('settings.rules.outOnly')}</option>
            <option value="in">{t('settings.rules.inOnly')}</option>
          </select>
        </label>
        <label className="field">
          {t('transactions.col.category')}
          <select className="input" value={categoryId ?? ''} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t('settings.rules.chooseCategory')}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>
      {preview.data && (
        <div className="flex flex-col gap-1.5 rounded-xl bg-panel2 p-3">
          <p className="m-0 flex items-center gap-2 text-[13px] font-semibold">
            {cat && <CatIcon cat={cat} size="sm" />}
            {preview.data.matches === 0
              ? t('settings.rules.previewNone')
              : cat
                ? t('settings.rules.previewChange', { count: preview.data.matches, change: preview.data.wouldChange, category: cat.name })
                : t('settings.rules.previewMatches', { count: preview.data.matches })}
          </p>
          {preview.data.sample.slice(0, 3).map((s) => <p key={s.id} className="m-0 truncate text-xs text-muted">{s.description}</p>)}
        </div>
      )}
      <InlineError error={preview.error ?? create.error ?? update.error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!valid || create.isPending || update.isPending} onClick={save}>{rule ? t('common.save') : t('settings.rules.create')}</Button>
      </div>
    </Dialog>
  );
}
