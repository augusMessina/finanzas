import type { AssetWithValue } from '@finanzas/core';
import { useQueryClient } from '@tanstack/react-query';
import { Landmark, Pencil, Plus, RefreshCw, TrendingUp, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import type { AccountView, ConnectionView } from '../../../shared/ipc.ts';
import { ConnectBankDialog } from '../components/ConnectBank.tsx';
import { Button, Confirm, Dialog, Empty, ErrorBox, IconButton, InlineError, Menu, PageHeader, Skel, Switch } from '../components/ui.tsx';
import { api, useApi, useApiMutation } from '../lib/api.ts';
import { amountInput, date, dayTime, localDate, money, parseAmount, time } from '../lib/format.ts';
import { useSyncState } from '../lib/sync.ts';

export function Accounts() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const connections = useApi('connections:list', []);
  const assets = useApi('assets:list', []);
  const totals = useApi('overview', [localDate().slice(0, 7)]);
  const [connect, setConnect] = useState<{ reconnect?: string } | null>(null);
  const [addAsset, setAddAsset] = useState(false);

  useEffect(() => {
    if (params.get('conectar')) setConnect({});
    else if (params.get('reconectar')) setConnect({ reconnect: params.get('reconectar')! });
    else if (params.get('activo')) setAddAsset(true);
    if (params.size) setParams({}, { replace: true });
  }, [params, setParams]);

  const conns = connections.data ?? [];
  const activeAssets = (assets.data ?? []).filter((a) => !a.archived);

  const reconnecting = connect?.reconnect ? conns.find((c) => c.aspspName === connect.reconnect) : undefined;
  const reconnectBank = reconnecting && { name: reconnecting.aspspName, country: reconnecting.aspspCountry };
  return (
    <>
      <PageHeader title={t('nav.accounts')} sub={totals.data && <>{t('accounts.inTotals')} <span className="num text-text">{money(totals.data.netWorth.total)}</span></>}>
        <Button onClick={() => setAddAsset(true)}><Plus size={18} />{t('accounts.addAsset')}</Button>
        <Button variant="primary" onClick={() => setConnect({})}><Landmark size={18} />{t('overview.connectBank')}</Button>
      </PageHeader>
      <ErrorBox error={connections.error ?? assets.error} onRetry={() => (void connections.refetch(), void assets.refetch())} />
      {connections.isLoading ? (
        <section className="card flex flex-col gap-3"><Skel w={200} h={20} /><Skel h={52} r={12} /><Skel h={52} r={12} /></section>
      ) : conns.length === 0 ? (
        <section className="card">
          <Empty icon={<Landmark size={24} />} title={t('accounts.noBanks')} actions={<Button variant="primary" size="lg" onClick={() => setConnect({})}>{t('overview.connectBank')}</Button>}>
            {t('accounts.noBanksBody')}
          </Empty>
        </section>
      ) : (
        conns.map((c) => <BankCard key={c.id} c={c} onReconnect={() => setConnect({ reconnect: c.aspspName })} />)
      )}
      <AssetsCard assets={activeAssets.filter((a) => a.isin == null)} onAdd={() => setAddAsset(true)} />
      <ConnectBankDialog open={!!connect && (!connect.reconnect || !!reconnectBank)} onOpenChange={(o) => !o && setConnect(null)} reconnect={reconnectBank} connected={conns.map((c) => ({ name: c.aspspName, country: c.aspspCountry }))} />
      {addAsset && <AssetDialog onClose={() => setAddAsset(false)} />}
    </>
  );
}

function BankCard({ c, onReconnect }: { c: ConnectionView; onReconnect: () => void }) {
  const { t } = useTranslation();
  const state = useSyncState();
  const sync = useApiMutation('sync:now');
  const expired = c.status !== 'active' || (c.daysLeft != null && c.daysLeft < 0);
  const expiring = !expired && c.daysLeft != null && c.daysLeft <= 10;
  const result = state?.lastResults.find((r) => r.connectionId === c.id);
  const failed = !state?.running && result?.status === 'error';
  const running = state?.running || sync.isPending;
  const fresh = result?.accounts.reduce((s, a) => s + a.newCount, 0) ?? 0;
  const visible = c.accounts.filter((a) => !a.hidden);
  const hidden = c.accounts.filter((a) => a.hidden);
  const [showHidden, setShowHidden] = useState(false);

  return (
    <section className="card flex flex-col gap-3" aria-labelledby={`b-${c.id}`}>
      <div className="flex flex-wrap items-center gap-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-panel2 text-lg font-extrabold text-accent" aria-hidden="true">{c.aspspName.charAt(0)}</span>
        <div className="min-w-[200px] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 id={`b-${c.id}`} className="h2">{c.aspspName}</h2>
            {expired ? (
              <span className="badge bad">{t('accounts.expired')}</span>
            ) : expiring ? (
              <span className="badge warn"><TriangleAlert size={14} />{c.daysLeft === 0 ? t('accounts.expiresToday') : t('accounts.expiresIn', { count: c.daysLeft! })}</span>
            ) : (
              c.validUntil && <span className="badge">{t('accounts.validUntil', { date: date(c.validUntil) })}</span>
            )}
          </div>
          {running ? (
            <p role="status" className="m-0 mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-muted"><span className="spin" style={{ width: 12, height: 12 }} aria-hidden="true" />{t('sync.syncing')}</p>
          ) : failed ? (
            <p className="m-0 mt-0.5 text-[13px] font-semibold text-danger">{state?.nextAutoSyncAt ? t('accounts.failedRetry', { bank: c.aspspName, time: time(state.nextAutoSyncAt) }) : t('banners.failed', { bank: c.aspspName })}</p>
          ) : expired ? (
            <p className="m-0 mt-0.5 text-[13px] font-semibold text-muted">{t('accounts.lastReceived', { when: dayTime(c.lastSuccessfulSyncAt) })}</p>
          ) : (
            <p className="m-0 mt-0.5 text-[13px] font-semibold text-muted">
              {t('accounts.lastSync', { when: c.lastSuccessfulSyncAt ? dayTime(c.lastSuccessfulSyncAt, { inline: true }) : t('format.never') })}
              {result?.status === 'ok' && fresh > 0 ? ` · ${t('accounts.fresh', { count: fresh })}` : ''}
            </p>
          )}
        </div>
        {!expired && (
          <Button disabled={running} onClick={() => sync.mutate([{ connectionIds: [c.id] }])}>
            <RefreshCw size={18} />
            {failed ? t('banners.retryNow') : t('sync.syncNow')}
          </Button>
        )}
        <Button variant={expired || expiring ? 'primary' : 'quiet'} onClick={onReconnect}>{t('banners.reconnect')}</Button>
      </div>
      <InlineError error={sync.error} />
      {c.accounts.length > 0 && <hr className="hr" />}
      {visible.map((a) => <AccountRow key={a.id} a={a} />)}
      {hidden.length > 0 && (
        <>
          {showHidden && hidden.map((a) => <AccountRow key={a.id} a={a} />)}
          <button type="button" className="link self-start" onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? t('accounts.hideHidden', { count: hidden.length }) : t('accounts.showHidden', { count: hidden.length })}
          </button>
        </>
      )}
    </section>
  );
}

function AccountRow({ a }: { a: AccountView }) {
  const { t } = useTranslation();
  const update = useApiMutation('accounts:update');
  const [editing, setEditing] = useState(false);
  // Banks often send the holder's name as the account name; the IBAN tail is more useful.
  const tail = a.ibanMasked?.replace(/\D/g, '').slice(-4);
  const label = a.displayName ?? (tail ? t('accounts.accountTail', { tail }) : (a.name ?? t('connect.account')));
  const off = !a.includeInTotals || a.hidden;
  return (
    <div className={`acc ${off ? 'off' : ''}`}>
      <div className="min-w-0">
        {editing ? (
          <input
            className="input"
            style={{ height: 32 }}
            defaultValue={label}
            autoFocus
            aria-label={t('accounts.nameLabel')}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== label) update.mutate([a.id, { displayName: v }]);
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <div className="accname">
            <span className="truncate">{label}</span>
            <IconButton label={t('accounts.renameOf', { name: label })} className="edit" style={{ width: 26, height: 26 }} onClick={() => setEditing(true)}>
              <Pencil size={14} />
            </IconButton>
          </div>
        )}
        <div className="text-xs font-semibold text-muted">
          {a.hidden ? t('accounts.hidden') : a.balanceAt ? t('accounts.balanceOf', { when: dayTime(a.balanceAt, { inline: true }) }) : t('accounts.noBalance')}
        </div>
      </div>
      <span className="num font-semibold text-muted">{a.ibanMasked ?? ''}</span>
      <span className="amt" style={{ fontSize: 15 }}>{money(a.balanceCents)}</span>
      <label className={`flex items-center justify-end gap-2.5 text-[13px] font-semibold ${off ? 'text-muted' : ''}`}>
        {t('accounts.includeInTotals')}
        <Switch checked={a.includeInTotals} onChange={(v) => update.mutate([a.id, { includeInTotals: v }])} label={t('accounts.includeLabel', { name: label })} />
      </label>
      <Menu
        label={t('accounts.moreOf', { name: label })}
        items={[
          { label: t('accounts.rename'), onSelect: () => setEditing(true) },
          a.hidden
            ? { label: t('accounts.showAccount'), onSelect: () => update.mutate([a.id, { hidden: false }]) }
            : { label: t('accounts.hideAccount'), onSelect: () => update.mutate([a.id, { hidden: true, includeInTotals: false }]) },
        ]}
      />
    </div>
  );
}

function AssetsCard({ assets, onAdd }: { assets: AssetWithValue[]; onAdd: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="card flex flex-col gap-3" aria-labelledby="ma">
      <div className="flex flex-wrap items-center gap-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-panel2 text-muted" aria-hidden="true"><TrendingUp size={18} /></span>
        <div className="flex-1">
          <h2 id="ma" className="h2">{t('accounts.assetsTitle')}</h2>
          <p className="m-0 mt-0.5 text-[13px] font-semibold text-muted">{t('accounts.assetsBody')}</p>
        </div>
        <Button onClick={onAdd}><Plus size={18} />{t('accounts.addAsset')}</Button>
      </div>
      {assets.length > 0 && <hr className="hr" />}
      {assets.map((a) => <AssetRow key={a.id} a={a} />)}
    </section>
  );
}

function AssetRow({ a }: { a: AssetWithValue }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<'value' | 'rename' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const update = useApiMutation('assets:update');
  const del = useApiMutation('assets:delete');
  return (
    <div className={`acc ${a.includeInTotals ? '' : 'off'}`}>
      <div className="min-w-0">
        <div className="accname truncate">{a.name}</div>
        {!a.includeInTotals && <div className="text-xs font-semibold text-muted">{t('accounts.outOfTotals')}</div>}
      </div>
      <span className="text-[13px] font-semibold text-muted">{a.latestValueDate ? t('accounts.updatedOn', { date: date(a.latestValueDate) }) : t('accounts.noValue')}</span>
      <span className="amt" style={{ fontSize: 15 }}>{money(a.latestValueCents)}</span>
      <div className="flex justify-end"><Button size="sm" onClick={() => setDialog('value')}>{t('accounts.updateValue')}</Button></div>
      <Menu
        label={t('accounts.moreOf', { name: a.name })}
        items={[
          { label: t('accounts.rename'), onSelect: () => setDialog('rename') },
          { label: a.includeInTotals ? t('accounts.excludeFromTotals') : t('accounts.includeInTheTotals'), onSelect: () => update.mutate([a.id, { includeInTotals: !a.includeInTotals }]) },
          { label: t('accounts.archive'), onSelect: () => update.mutate([a.id, { archived: true }]) },
          { label: t('common.delete'), danger: true, onSelect: () => setDeleting(true) },
        ]}
      />
      <Confirm open={deleting} onOpenChange={setDeleting} title={t('common.deleteTitle', { name: a.name })} action={t('common.delete')} onConfirm={() => del.mutate([a.id])}>
        {t('accounts.confirmDelete')}
      </Confirm>
      {dialog && <AssetDialog asset={a} mode={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** Create an asset, update its value, or rename it. */
function AssetDialog({ asset, mode, onClose }: { asset?: AssetWithValue; mode?: 'value' | 'rename'; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(asset?.name ?? '');
  const [value, setValue] = useState(asset?.latestValueCents != null ? amountInput(asset.latestValueCents) : '');
  const [day, setDay] = useState(localDate());
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const cents = parseAmount(value, { allowNegative: true }) ?? null;
  const creating = !asset;
  const showName = creating || mode === 'rename';
  const showValue = creating || mode === 'value';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      let id = asset?.id;
      if (creating) id = (await api['assets:create']({ name: name.trim() })).find((a) => a.name === name.trim())?.id;
      else if (mode === 'rename') await api['assets:update'](asset.id, { name: name.trim() });
      if (showValue && id != null && cents != null) await api['assets:setValue'](id, day, cents);
      await qc.invalidateQueries();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={creating ? t('accounts.addAsset') : mode === 'rename' ? t('accounts.rename') : t('accounts.updateTitle', { name: asset.name })} width={440}>
      {showName && <label className="field">{t('accounts.name')}<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('accounts.namePlaceholder')} autoFocus /></label>}
      {showValue && (
        <div className="flex gap-2">
          <label className="field flex-[1.4]">{t('accounts.value')}<input className="input num" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={money(0).replace(/[^\d.,]/g, '')} autoFocus={!creating} /></label>
          <label className="field flex-1">{t('accounts.asOf')}<input className="input num" type="date" value={day} max={localDate()} onChange={(e) => setDay(e.target.value)} /></label>
        </div>
      )}
      <InlineError error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>{t('common.cancel')}</Button>
        <Button
          variant="primary"
          disabled={busy || (showName && !name.trim()) || (showValue && !creating && cents == null) || (creating && value.trim() !== '' && cents == null)}
          onClick={() => void save()}
        >
          {creating ? t('accounts.addAsset') : t('common.save')}
        </Button>
      </div>
    </Dialog>
  );
}
