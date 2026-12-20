import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router';
import { toast, Toaster } from 'sonner';
import type { SyncState } from '../../shared/ipc.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { api, useApi, useEvent } from './lib/api.ts';
import { SyncContext } from './lib/sync.ts';
import { i18n, localize } from '../../shared/i18n/i18n.ts';
import { list, time } from './lib/format.ts';
import { useLocaleSync } from './lib/locale.ts';
import { Accounts } from './pages/Accounts.tsx';
import { Categories } from './pages/Categories.tsx';
import { Evolution } from './pages/Evolution.tsx';
import { InvestmentDetail } from './pages/InvestmentDetail.tsx';
import { Investments } from './pages/Investments.tsx';
import { Onboarding } from './pages/Onboarding.tsx';
import { Overview } from './pages/Overview.tsx';
import { SettingsPage } from './pages/settings/Settings.tsx';
import { Transactions } from './pages/Transactions.tsx';
import { UpdateBanner } from './components/Updates.tsx';

export function App() {
  const qc = useQueryClient();
  const secrets = useApi('secrets:status', []);
  const connections = useApi('connections:list', []);
  const initialSync = useApi('sync:state', []);
  const [live, setLive] = useState<SyncState | null>(null);
  const state = live ?? initialSync.data ?? null;
  // Decided once at start: a first run stays in onboarding until its last step, even after the
  // credentials are saved.
  const [onboarding, setOnboarding] = useState<boolean | null>(null);
  const language = useLocaleSync();

  useEffect(() => {
    if (onboarding === null && secrets.data) setOnboarding(!secrets.data.configured);
  }, [onboarding, secrets.data]);

  useEvent('sync:state', useCallback((s: SyncState) => setLive(s), []));
  useEvent('data:changed', useCallback(() => void qc.invalidateQueries(), [qc]));

  if (secrets.isLoading || connections.isLoading || onboarding === null) return null;
  // Data without credentials (imported from another computer, or credentials cleared): ask only for those.
  const hasBanks = (connections.data?.length ?? 0) > 0;
  if (onboarding || !secrets.data?.configured) {
    return (
      <>
        <Onboarding
          startAt={secrets.data?.configured ? 'banco' : onboarding && !hasBanks ? 'bienvenida' : 'credenciales'}
          onDone={() => {
            setOnboarding(false);
            void qc.invalidateQueries();
          }}
        />
        <AppToaster />
      </>
    );
  }

  return (
    <SyncContext.Provider value={state}>
      {/* Keyed by language: the date and money formatters aren't React state, so remount the pages. */}
      <div key={language} className="flex h-full">
        <Sidebar state={state} />
        <main id="app-scroll" className="scroll-page min-w-0 flex-1">
          <div className="mx-auto flex max-w-[1600px] flex-col gap-4 pt-5 pr-[18px] pb-10 pl-8">
            <UpdateBanner />
            <Routes>
              <Route path="/" element={<Navigate to="/resumen" replace />} />
              <Route path="/resumen" element={<Overview />} />
              <Route path="/categorias" element={<Categories />} />
              <Route path="/evolucion" element={<Evolution />} />
              <Route path="/movimientos" element={<Transactions />} />
              <Route path="/cuentas" element={<Accounts />} />
              <Route path="/inversiones" element={<Investments />} />
              <Route path="/inversiones/:id" element={<InvestmentDetail />} />
              <Route path="/ajustes/*" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/resumen" replace />} />
            </Routes>
          </div>
        </main>
      </div>
      <SyncToasts state={state} />
      <AppToaster />
    </SyncContext.Provider>
  );
}

function AppToaster() {
  return (
    <Toaster
      position="bottom-right"
      duration={5000}
      toastOptions={{
        unstyled: true,
        className: 'flex items-center gap-3 rounded-2xl bg-panel py-3 pr-2.5 pl-4 shadow-pop min-w-[340px] max-w-[420px] text-text',
        classNames: { title: 'font-bold', description: 'text-xs font-semibold text-muted', actionButton: 'btn sm quiet ml-auto' },
      }}
    />
  );
}

/** "Up to date" / "X didn't respond" when a sync run finishes with something to say. */
function SyncToasts({ state }: { state: SyncState | null }) {
  const navigate = useNavigate();
  const wasRunning = useRef(false);
  useEffect(() => {
    if (!state) return;
    if (state.running) {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    const results = state.lastResults;
    const failed = results.filter((r) => r.status === 'error');
    const fresh = results.flatMap((r) => r.accounts.map((a) => ({ bank: r.aspspName, n: a.newCount }))).filter((a) => a.n > 0);
    const total = fresh.reduce((s, a) => s + a.n, 0);
    if (failed.length) {
      toast.error(i18n.t('sync.failed', { count: failed.length, banks: list(failed.map((f) => f.aspspName)) }), {
        description: state.nextAutoSyncAt ? i18n.t('sync.retryAt', { time: time(state.nextAutoSyncAt) }) : localize(failed[0]?.message ?? ''),
        action: { label: i18n.t('sync.retry'), onClick: () => void api['sync:now']({ connectionIds: failed.map((f) => f.connectionId) }).catch(() => undefined) },
      });
    } else if (total > 0) {
      const banks = list([...new Set(fresh.map((f) => f.bank))]);
      toast.success(i18n.t('sync.upToDate'), {
        description: i18n.t('sync.newFrom', { count: total, banks }),
        action: { label: i18n.t('sync.see'), onClick: () => navigate('/movimientos') },
      });
    }
  }, [state, navigate]);
  return null;
}
