import type { Category, TransactionRow } from '@finanzas/core';
import { Calendar, ChevronDown, Download, SearchX } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { i18n } from '../../../shared/i18n/i18n.ts';
import type { ChannelArgs } from '../../../shared/ipc.ts';
import { CategoryPicker } from '../components/CategoryPicker.tsx';
import { VirtualList } from '../components/VirtualList.tsx';
import { amountClass, amountText, isPending } from '../components/TxRow.tsx';
import { Button, Dialog, Empty, ErrorBox, InlineError, Menu, Popover, Seg, SearchInput, Skel, Switch } from '../components/ui.tsx';
import { toast } from 'sonner';
import { api, useApi, useApiMutation } from '../lib/api.ts';
import { CatIcon } from '../lib/categories.tsx';
import { useAccountLabels } from '../lib/hooks.ts';
import { addMonths, amountInput, currentMonth, date, dateRange, localDate, monthBounds, monthLabel, monthName, moneyShort, parseAmount, shortDate, signed } from '../lib/format.ts';

type Filter = ChannelArgs<'transactions:list'>[0];
type Direction = 'all' | 'in' | 'out';
interface Range {
  key: string;
  label: string;
  /** For "You're looking for … in <phrase>". */
  phrase: string;
  from?: string;
  to?: string;
}

function presets(): Range[] {
  const m = currentMonth();
  const today = localDate();
  const ago = (months: number) => {
    const d = new Date();
    d.setMonth(d.getMonth() - months);
    return localDate(d);
  };
  const t = i18n.t;
  return [
    { ...monthRange(m), key: 'mes' },
    { ...monthRange(addMonths(m, -1)), key: 'anterior' },
    { key: '3m', label: t('transactions.range.last3'), phrase: t('transactions.range.last3Phrase'), from: ago(3), to: today },
    { key: '12m', label: t('transactions.range.last12'), phrase: t('transactions.range.last12Phrase'), from: ago(12), to: today },
    { key: 'todo', label: t('transactions.range.all'), phrase: t('transactions.range.allPhrase') },
  ];
}
const monthRange = (m: string): Range => ({ key: `m:${m}`, label: monthLabel(m), phrase: i18n.t('transactions.range.monthPhrase', { month: monthName(m), year: m.slice(0, 4) }), ...monthBounds(m) });
const rangeLabel = (r: Range) => (r.from && r.to && r.key.startsWith('m') ? dateRange(r.from, r.to) : r.label);
const PAGE = 200;

export function Transactions() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [range, setRange] = useState<Range>(() => (params.get('mes') ? monthRange(params.get('mes')!) : params.get('q') ? presets()[4]! : presets()[0]!));
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<(number | null)[]>(() => {
    const c = params.get('cat');
    return c ? [c === 'none' ? null : Number(c)] : [];
  });
  const [min, setMin] = useState<number | undefined>();
  const [max, setMax] = useState<number | undefined>();
  const [direction, setDirection] = useState<Direction>('all');
  const [transfers, setTransfers] = useState(true);
  const [limit, setLimit] = useState(PAGE);

  // Links from other screens set the filters once; clear the URL so they don't stick.
  useEffect(() => {
    if (params.size) setParams({}, { replace: true });
  }, [params, setParams]);

  const categories = useApi('categories:list', []);
  const connections = useApi('connections:list', []);
  const labels = useAccountLabels();
  const accounts = useMemo(() => (connections.data ?? []).flatMap((c) => c.accounts.map((a) => ({ id: a.id, name: labels.get(a.id)?.label ?? c.aspspName, bank: a.ibanMasked ?? c.aspspName }))), [connections.data, labels]);

  const filter: Filter = {
    from: range.from,
    to: range.to,
    accountIds: accountIds.length ? accountIds : undefined,
    categoryIds: categoryIds.length ? categoryIds : undefined,
    search: search.trim() || undefined,
    minAmount: min,
    maxAmount: max,
    direction: direction === 'all' ? undefined : direction,
  };
  // Back to the first page whenever the filters change.
  const filterKey = JSON.stringify([filter, transfers]);
  useEffect(() => setLimit(PAGE), [filterKey]);
  const list = useApi('transactions:list', [{ ...filter, includeTransfers: transfers, limit }], { placeholderData: (p) => p });
  const loadMore = useCallback(() => setLimit((l) => l + PAGE), []);
  const net = useApi('transactions:list', [{ ...filter, includeTransfers: false, limit: 1 }]);

  const activeFilters = (range.key !== 'todo' ? 1 : 0) + (accountIds.length ? 1 : 0) + (categoryIds.length ? 1 : 0) + (min != null || max != null ? 1 : 0) + (direction !== 'all' ? 1 : 0) + (search.trim() ? 1 : 0);
  const clearAll = () => {
    setRange(presets()[4]!);
    setAccountIds([]);
    setCategoryIds([]);
    setMin(undefined);
    setMax(undefined);
    setDirection('all');
    setSearch('');
  };

  const catName = (id: number | null) => (id == null ? t('categories.uncategorized') : (categories.data?.find((c) => c.id === id)?.name ?? '…'));

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="h1">{t('nav.transactions')}</h1>
        <div className="flex max-w-full items-center gap-2">
        <Button
          variant="quiet"
          title={t('transactions.exportTooltip')}
          disabled={!list.data?.total}
          onClick={() =>
            void api['transactions:exportCsv']({ ...filter, includeTransfers: transfers })
              .then((r) => r && toast.success(t('transactions.exported', { count: r.count }), { description: r.path }))
              .catch((e: unknown) => toast.error(t('transactions.exportFailed'), { description: e instanceof Error ? e.message : String(e) }))
          }
        >
          <Download size={16} aria-hidden="true" />
          {t('transactions.export')}
        </Button>
        <SearchInput
          style={{ width: 380 }}
          className="max-w-full"
          type="search"
          placeholder={t('transactions.searchPlaceholder')}
          aria-label={t('transactions.searchLabel')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Popover
          width={260}
          trigger={
            <button type="button" className={`chip ${range.key !== 'todo' ? 'on' : ''}`}>
              <Calendar size={14} aria-hidden="true" />
              {rangeLabel(range)}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          }
        >
          <RangeOptions value={range} onChange={setRange} />
        </Popover>
        <Popover width={300} trigger={<FilterChip on={accountIds.length > 0} count={accountIds.length}>{accountIds.length === 1 ? accounts.find((a) => a.id === accountIds[0])?.name : t('transactions.allAccounts')}</FilterChip>}>
          <MultiList items={accounts.map((a) => ({ id: a.id, label: a.name, sub: a.bank }))} value={accountIds} onChange={setAccountIds} />
        </Popover>
        <Popover width={300} trigger={<FilterChip on={categoryIds.length > 0} count={categoryIds.length}>{categoryIds.length === 1 ? t('transactions.categoriesOne', { name: catName(categoryIds[0]!) }) : t('nav.categories')}</FilterChip>}>
          <MultiList
            items={[...(categories.data ?? []).map((c) => ({ id: c.id as number | null, label: c.name, cat: c })), { id: null, label: t('categories.uncategorized'), cat: null }]}
            value={categoryIds}
            onChange={setCategoryIds}
            searchable
          />
        </Popover>
        <Popover width={280} trigger={<FilterChip on={min != null || max != null}>{amountLabel(min, max)}</FilterChip>}>
          <AmountFilter min={min} max={max} onChange={(a, b) => (setMin(a), setMax(b))} />
        </Popover>
        <Seg
          label={t('transactions.direction')}
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'all', label: t('transactions.dirAll') },
            { value: 'in', label: t('transactions.dirIn') },
            { value: 'out', label: t('transactions.dirOut') },
          ]}
        />
        <label className="ml-1 inline-flex items-center gap-2 text-[13px] font-semibold">
          <Switch checked={transfers} onChange={setTransfers} label={t('transactions.showTransfers')} />
          {t('transactions.transfers')}
        </label>
        {activeFilters > 1 && <Button size="sm" variant="quiet" onClick={clearAll}>{t('transactions.clearAll')}</Button>}
      </div>

      {list.error ? (
        <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <TableSkeleton />
      ) : list.data.total === 0 ? (
        <>
          <p className="num m-0 text-[15px] font-bold">{t('common.transactions', { count: 0 })}</p>
          <NoResults filter={filter} transfers={transfers} search={search} range={range} catLabel={categoryIds.length ? categoryIds.map(catName).join(', ') : null} activeFilters={activeFilters} onClear={{ search: () => setSearch(''), range: () => setRange(presets()[4]!), categories: () => setCategoryIds([]), amount: () => (setMin(undefined), setMax(undefined)), accounts: () => setAccountIds([]), direction: () => setDirection('all') }} />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <p className="num m-0 text-[15px] font-bold">
              {t('common.transactions', { count: list.data.total })}
              {net.data && (
                <>
                  {' · '}
                  <span className={net.data.sumCents > 0 ? 'text-in' : ''}>{signed(net.data.sumCents)}</span>
                </>
              )}
            </p>
            {transfers && <p className="m-0 text-[13px] text-muted">{t('transactions.transfersNote')}</p>}
          </div>
          <section className="card" style={{ padding: '8px 10px' }} aria-label={t('transactions.listLabel')}>
            <div className="mrow thead" style={{ minHeight: 36 }}>
              <span>{t('transactions.col.date')}</span>
              <span>{t('transactions.col.description')}</span>
              <span>{t('transactions.col.category')}</span>
              <span>{t('transactions.col.account')}</span>
              <span className="text-right">{t('transactions.col.amount')}</span>
              <span />
            </div>
            <hr className="hr mx-3 mb-1" />
            <VirtualList
              items={list.data.rows}
              total={list.data.total}
              getKey={(r) => r.id}
              loadingMore={list.isFetching}
              onNeedMore={loadMore}
              render={(r) => <Row t={r} categories={categories.data ?? NO_CATEGORIES} account={labels.get(r.accountId)?.label ?? r.accountName ?? t('connect.account')} />}
            />
          </section>
        </>
      )}
    </>
  );
}

function FilterChip({ on, count, children, ...rest }: { on: boolean; count?: number; children: ReactNode }) {
  return (
    <button type="button" className={`chip ${on ? 'on' : ''}`} {...rest}>
      {children}
      {count != null && count > 1 && <span className="count">{count}</span>}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  );
}

const amountLabel = (min?: number, max?: number) => {
  const t = i18n.t;
  if (min != null && max != null) return t('transactions.amount.between', { min: moneyShort(min), max: moneyShort(max) });
  if (min != null) return t('transactions.amount.over', { min: moneyShort(min) });
  if (max != null) return t('transactions.amount.upTo', { max: moneyShort(max) });
  return t('transactions.amount.label');
};

function RangeOptions({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="flex flex-col gap-0.5">
      {presets().map((r) => (
        <button key={r.key} type="button" className={`opt ${r.label === value.label ? 'sel' : ''}`} onClick={() => onChange(r)}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

function MultiList<T extends string | number | null>({ items, value, onChange, searchable }: { items: { id: T; label: string; sub?: string; cat?: Category | null }[]; value: T[]; onChange: (v: T[]) => void; searchable?: boolean }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const shown = items.filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: T) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <>
      {searchable && <SearchInput inset placeholder={t('transactions.search')} aria-label={t('transactions.search')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}
      <div className="scroll-list -mr-[11px] flex max-h-[320px] flex-col gap-0.5 pr-px">
        {shown.map((i) => (
          <label key={String(i.id)} className="opt cursor-pointer">
            <input type="checkbox" checked={value.includes(i.id)} onChange={() => toggle(i.id)} style={{ width: 16, height: 16, accentColor: 'var(--accent)', margin: 0 }} />
            {i.cat !== undefined && <CatIcon cat={i.cat} size="sm" />}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{i.label}</span>
              {i.sub && <span className="text-xs text-muted">{i.sub}</span>}
            </span>
          </label>
        ))}
        {items.length === 0 && <p className="m-0 px-2.5 py-2 text-[13px] text-muted">{t('transactions.nothingToChoose')}</p>}
      </div>
      {value.length > 0 && <Button size="sm" variant="quiet" onClick={() => onChange([])}>{t('transactions.clearFilter')}</Button>}
    </>
  );
}

function AmountFilter({ min, max, onChange }: { min?: number; max?: number; onChange: (min?: number, max?: number) => void }) {
  const { t } = useTranslation();
  const [a, setA] = useState(min != null ? amountInput(min) : '');
  const [b, setB] = useState(max != null ? amountInput(max) : '');
  return (
    <>
      <p className="m-0 text-[13px] text-muted">{t('transactions.amount.hint')}</p>
      <div className="flex gap-2">
        <label className="field flex-1">{t('transactions.amount.from')}<input className="input num" inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="field flex-1">{t('transactions.amount.to')}<input className="input num" inputMode="decimal" value={b} onChange={(e) => setB(e.target.value)} /></label>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="quiet" onClick={() => (setA(''), setB(''), onChange(undefined, undefined))}>{t('transactions.amount.clear')}</Button>
        <Button size="sm" variant="primary" onClick={() => onChange(parseAmount(a), parseAmount(b))}>{t('transactions.amount.apply')}</Button>
      </div>
    </>
  );
}

const NO_CATEGORIES: Category[] = [];

/** Memoized: rows whose data didn't change aren't re-rendered when the list updates. */
const Row = memo(function Row({ t, categories, account }: { t: TransactionRow; categories: Category[]; account: string }) {
  const { t: tr } = useTranslation();
  const pending = isPending(t);
  const setTransfer = useApiMutation('transactions:setTransfer');
  const [notes, setNotes] = useState(false);
  const sub = t.notes ? tr('transactions.notePrefix', { note: t.notes }) : t.counterpartyName && t.counterpartyName !== t.description ? t.counterpartyName : t.isTransfer ? tr('transactions.betweenAccounts') : '';
  const badge = pending ? <span className="badge pend">{tr('tx.pending')}</span> : t.isTransfer ? <span className="badge">{tr('tx.transfer')}</span> : null;
  return (
    <div className={`mrow ${pending ? 'pending' : ''} ${t.isTransfer ? 'transfer' : ''}`}>
      <span className="num text-[13px] font-semibold text-muted">{shortDate(t.date)}</span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="txd" title={t.description}>{t.description}</span>
          {badge}
        </span>
        {sub && <span className="txs">{sub}</span>}
      </span>
      <span className="min-w-0">
        {t.isTransfer ? (
          <span className="cbadge" style={{ cursor: 'default', background: 'transparent', paddingLeft: 0 }}>
            <CatIcon cat={null} size="sm" transfer />
            <span className="text-muted">{tr('tx.transfer')}</span>
          </span>
        ) : (
          <CategoryPicker t={t} categories={categories} />
        )}
      </span>
      <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
        <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-panel2 text-[11px] font-extrabold">{account.charAt(0).toUpperCase()}</span>
        <span className="truncate">{account}</span>
      </span>
      <span className={`amt ${amountClass(t)}`}>{amountText(t)}</span>
      <Menu
        label={tr('transactions.moreActions')}
        items={[
          t.isTransfer
            ? { label: tr('transactions.notTransfer'), onSelect: () => setTransfer.mutate([t.id, false]) }
            : { label: tr('transactions.markTransfer'), onSelect: () => setTransfer.mutate([t.id, true]) },
          ...(t.transferSource === 'manual' ? [{ label: tr('transactions.autoDetect'), onSelect: () => setTransfer.mutate([t.id, null]) }] : []),
          { label: t.notes ? tr('transactions.editNote') : tr('transactions.addNote'), onSelect: () => setNotes(true) },
        ]}
      />
      {notes && <NotesDialog t={t} onClose={() => setNotes(false)} />}
    </div>
  );
});

function NotesDialog({ t, onClose }: { t: TransactionRow; onClose: () => void }) {
  const { t: tr } = useTranslation();
  const [text, setText] = useState(t.notes ?? '');
  const save = useApiMutation('transactions:setNotes');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={tr('transactions.noteTitle')} width={460}>
      <p className="m-0 text-[13px] text-muted">{t.description} · {date(t.date)}</p>
      <textarea className="input" style={{ height: 110, padding: 12, resize: 'vertical' }} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} autoFocus aria-label={tr('transactions.note')} />
      <InlineError error={save.error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>{tr('common.cancel')}</Button>
        <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate([t.id, text.trim() || null], { onSuccess: onClose })}>{tr('transactions.saveNote')}</Button>
      </div>
    </Dialog>
  );
}

type Clearers = Record<'search' | 'range' | 'categories' | 'amount' | 'accounts' | 'direction', () => void>;

/** "Quita un filtro para ver resultados", with how many each removal would bring back. */
function NoResults({ filter, transfers, search, range, catLabel, activeFilters, onClear }: { filter: Filter; transfers: boolean; search: string; range: Range; catLabel: string | null; activeFilters: number; onClear: Clearers }) {
  const { t } = useTranslation();
  const base = { ...filter, includeTransfers: transfers, limit: 1 };
  const options: { key: keyof Clearers; label: string; f: Filter; on: boolean }[] = [
    { key: 'amount', label: t('transactions.noResults.withoutAmount'), f: { ...base, minAmount: undefined, maxAmount: undefined }, on: filter.minAmount != null || filter.maxAmount != null },
    { key: 'categories', label: t('transactions.noResults.withoutCategory'), f: { ...base, categoryIds: undefined }, on: !!filter.categoryIds },
    { key: 'search', label: t('transactions.noResults.withoutSearch', { search: search.trim() }), f: { ...base, search: undefined }, on: !!filter.search },
    { key: 'range', label: t('transactions.noResults.wholeHistory'), f: { ...base, from: undefined, to: undefined }, on: !!(filter.from || filter.to) },
    { key: 'accounts', label: t('transactions.noResults.allAccounts'), f: { ...base, accountIds: undefined }, on: !!filter.accountIds },
    { key: 'direction', label: t('transactions.noResults.bothDirections'), f: { ...base, direction: undefined }, on: !!filter.direction },
  ];
  const parts = [
    search.trim() && t('common.quoted', { text: search.trim() }),
    catLabel && t('transactions.noResults.inCategory', { category: catLabel }),
    filter.direction && (filter.direction === 'in' ? t('transactions.noResults.moneyIn') : t('transactions.noResults.moneyOut')),
    filter.minAmount != null && t('transactions.noResults.over', { amount: moneyShort(filter.minAmount) }),
    range.key !== 'todo' && range.phrase,
  ].filter((p): p is string => !!p);
  return (
    <section className="card" style={{ padding: '12px 24px 36px' }}>
      <div style={{ paddingTop: 16 }}>
        <Empty icon={<SearchX size={24} />} title={activeFilters ? t('transactions.noResults.title') : t('transactions.noResults.emptyTitle')}>
          {activeFilters ? t('transactions.noResults.lookingFor', { parts: parts.join(', ') }) : t('transactions.noResults.emptyBody')}
        </Empty>
        <div className="mx-auto -mt-4 flex w-full max-w-[440px] flex-col gap-1.5">
          {options.filter((o) => o.on).map((o) => (
            <Suggestion key={o.key} label={o.label} filter={o.f} onClick={onClear[o.key]} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Suggestion({ label, filter, onClick }: { label: string; filter: Filter; onClick: () => void }) {
  const { t } = useTranslation();
  const q = useApi('transactions:list', [filter]);
  const n = q.data?.total;
  return (
    <button type="button" className="opt" style={{ height: 44, background: 'var(--panel2)', borderRadius: 12, padding: '0 14px' }} onClick={onClick} disabled={n === 0}>
      <span className="flex-1">{label}</span>
      <span className="num text-[13px] text-muted">{n == null ? '…' : t('common.transactions', { count: n })}</span>
    </button>
  );
}

function TableSkeleton() {
  return (
    <section className="card flex flex-col gap-4" style={{ padding: '18px 22px' }} aria-busy="true">
      {['60%', '45%', '70%', '50%', '62%', '40%', '55%'].map((w) => (
        <div key={w} className="grid items-center gap-3" style={{ gridTemplateColumns: '72px minmax(0,1fr) 220px 160px 128px' }}>
          <Skel w={44} />
          <Skel w={w} />
          <Skel w={120} h={24} r={999} />
          <Skel w={100} />
          <Skel w={80} style={{ justifySelf: 'end' }} />
        </div>
      ))}
    </section>
  );
}

