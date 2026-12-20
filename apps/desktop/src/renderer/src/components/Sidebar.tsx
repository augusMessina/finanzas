import { ChartLine, ChartPie, Landmark, LayoutDashboard, List, RefreshCw, SlidersVertical, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import type { SyncState } from '../../../shared/ipc.ts';
import { api, useApi } from '../lib/api.ts';
import { ago, list, time } from '../lib/format.ts';
import { UpdatePill } from './Updates.tsx';
import { failedConnections } from '../lib/sync.ts';
import { Button } from './ui.tsx';

const NAV = [
  { to: '/resumen', label: 'nav.overview', icon: LayoutDashboard },
  { to: '/categorias', label: 'nav.categories', icon: ChartPie },
  { to: '/evolucion', label: 'nav.evolution', icon: ChartLine },
  { to: '/inversiones', label: 'nav.investments', icon: TrendingUp },
  { to: '/movimientos', label: 'nav.transactions', icon: List },
  { to: '/cuentas', label: 'nav.accounts', icon: Landmark },
  { to: '/ajustes', label: 'nav.settings', icon: SlidersVertical },
] as const;

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <span aria-hidden="true" className="grid h-[30px] w-[30px] place-items-center rounded-[10px] bg-accent">
        <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="var(--accent-ink)" strokeWidth={2.4} strokeLinecap="round">
          <path d="M5 19V12 M10 19V8 M15 19v-5 M20 19V5" />
        </svg>
      </span>
      <span style={{ fontWeight: 800, fontSize: 17, letterSpacing: '-0.02em' }}>Finanzas</span>
    </div>
  );
}

export function Sidebar({ state }: { state: SyncState | null }) {
  const { t } = useTranslation();
  const connections = useApi('connections:list', []);
  const conns = connections.data ?? [];
  const needsAttention = conns.some((c) => c.status !== 'active' || (c.daysLeft != null && c.daysLeft <= 10));
  const failed = failedConnections(state);
  const syncNow = (ids?: string[]) => void api['sync:now'](ids ? { connectionIds: ids } : undefined).catch(() => undefined);

  return (
    <aside className="flex w-[232px] shrink-0 flex-col gap-0.5 border-r border-line px-3.5 pt-5 pb-[18px]">
      <div className="px-2.5 pt-0.5 pb-[22px]">
        <Logo />
      </div>
      <nav aria-label={t('nav.label')} className="flex flex-col gap-0.5">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `nav ${isActive ? 'active' : ''}`}>
            <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>{t(label)}</span>
            {to === '/cuentas' && needsAttention && <span className="ml-auto h-2 w-2 rounded-full bg-warn" role="img" aria-label={t('nav.needsAttention')} />}
          </NavLink>
        ))}
      </nav>
      <div className="flex-1" />
      <UpdatePill />
      <div className="mt-2 flex flex-col gap-2 rounded-2xl bg-panel p-3">
        {connections.isSuccess && conns.length === 0 ? (
          <>
            <Button className="w-full" disabled>
              <RefreshCw size={18} /> {t('sync.syncNow')}
            </Button>
            <p className="m-0 text-center text-xs font-semibold text-muted">{t('sync.noBanks')}</p>
          </>
        ) : state?.running ? (
          <>
            <Button className="w-full" disabled style={{ opacity: 1 }}>
              <span className="spin" aria-hidden="true" /> {t('sync.syncing')}
            </Button>
            <div className="progress indeterminate" aria-hidden="true">
              <span />
            </div>
            <p role="status" className="m-0 text-center text-xs font-semibold text-muted">
              {conns.length === 1 ? conns[0]!.aspspName : t('sync.banks', { count: conns.length })}
            </p>
          </>
        ) : failed.length ? (
          <>
            <Button className="w-full" onClick={() => syncNow(failed.map((f) => f.connectionId))}>
              <RefreshCw size={18} /> {t('sync.retry')}
            </Button>
            <p className="m-0 text-center text-xs font-bold text-danger">
              {t('sync.failed', { count: failed.length, banks: list(failed.map((f) => f.aspspName)) })}
            </p>
            {state?.nextAutoSyncAt && <p className="-mt-1.5 mb-0 text-center text-xs font-semibold text-muted">{t('sync.autoRetryAt', { time: time(state.nextAutoSyncAt) })}</p>}
          </>
        ) : (
          <>
            <Button className="w-full" onClick={() => syncNow()}>
              <RefreshCw size={18} /> {t('sync.syncNow')}
            </Button>
            <p className="m-0 text-center text-xs font-semibold text-muted">{t('sync.updated', { ago: ago(state?.lastFinishedAt) })}</p>
          </>
        )}
      </div>
    </aside>
  );
}
