import { CircleArrowUp, CircleCheck } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateState } from '../../../shared/ipc.ts';
import { api, useApi, useApiMutation, useEvent } from '../lib/api.ts';
import { dayTime, decimal, percent } from '../lib/format.ts';
import { Banner, Button, Switch } from './ui.tsx';

/** The latest update state from main: the initial value, then every change it pushes. */
function useUpdateState(): UpdateState | null {
  const initial = useApi('updates:state', []);
  const [live, setLive] = useState<UpdateState | null>(null);
  useEvent('updates:state', useCallback((s: UpdateState) => setLive(s), []));
  return live ?? initial.data ?? null;
}

/**
 * The banner can be hidden ("Hide", "When I quit", "Later"); the sidebar then shows a small
 * reminder. Shared by both, and reset whenever the update moves on to another step.
 */
let hiddenFor: string | null = null;
const hiddenListeners = new Set<() => void>();
const stepOf = (s: UpdateState | null) => (s ? `${s.version}:${s.status}` : '');
function useHidden(s: UpdateState | null): [boolean, (h: boolean) => void] {
  const hidden = useSyncExternalStore(
    (l) => (hiddenListeners.add(l), () => hiddenListeners.delete(l)),
    () => hiddenFor,
  );
  const set = useCallback((h: boolean) => {
    hiddenFor = h ? stepOf(s) : null;
    hiddenListeners.forEach((l) => l());
  }, [s]);
  return [hidden !== null && hidden === stepOf(s), set];
}

const openUrl = (url?: string) => url && window.open(url);
const call = (p: Promise<unknown>) => void p.catch(() => undefined);
const download = () => call(api['updates:download']());
const restart = () => call(api['updates:restart']());
const mb = (bytes: number) => decimal(bytes / 1_000_000, 1);

/** "Finanzas X is available" above every screen, from finding the update to installing it. */
export function UpdateBanner() {
  const { t } = useTranslation();
  const s = useUpdateState();
  const info = useApi('app:info', []);
  const [hidden, setHidden] = useHidden(s);
  if (!s || !s.version || hidden) return null;
  const mac = info.data?.platform === 'darwin';
  const v = { version: s.version };

  if (s.status === 'available' && !s.skipped) {
    return (
      <Banner
        tone="plain"
        icon={CircleArrowUp}
        title={t('updates.available', v)}
        actions={
          <>
            {s.notesUrl && <Button size="sm" variant="quiet" onClick={() => openUrl(s.notesUrl)}>{t('updates.whatsNew')}</Button>}
            <Button size="sm" variant="quiet" onClick={() => call(api['updates:skip']())}>{t('updates.notNow')}</Button>
            <Button size="sm" variant="primary" onClick={download}>{t('updates.download')}</Button>
          </>
        }
      />
    );
  }
  if (s.status === 'downloading') {
    const total = s.totalBytes ?? 0;
    return (
      <Banner
        tone="plain"
        icon={CircleArrowUp}
        title={t('updates.downloading', v)}
        progress={s.progress ?? 0}
        progressLabel={t('updates.downloading', v)}
        actions={
          <>
            <Button size="sm" variant="quiet" onClick={() => setHidden(true)}>{t('updates.hide')}</Button>
            <Button size="sm" onClick={() => call(api['updates:cancel']())}>{t('common.cancel')}</Button>
          </>
        }
      >
        {total > 0 && <span className="num">{t('updates.downloadedOf', { done: mb((s.progress ?? 0) * total), total: mb(total) })}</span>}
      </Banner>
    );
  }
  if ((s.status === 'ready' || s.status === 'opened') && s.kind === 'open') {
    return (
      <Banner
        tone="plain"
        icon={CircleCheck}
        title={t('updates.opened', v)}
        actions={
          <>
            <Button size="sm" variant="quiet" onClick={() => setHidden(true)}>{t('updates.later')}</Button>
            <Button size="sm" variant="primary" onClick={restart}>{t('updates.openInstaller')}</Button>
          </>
        }
      >
        {mac ? t('updates.openedMac') : t('updates.openedDeb')}
      </Banner>
    );
  }
  if (s.status === 'ready') {
    return (
      <Banner
        tone="plain"
        icon={CircleCheck}
        title={t('updates.ready', v)}
        actions={
          <>
            <Button size="sm" variant="quiet" onClick={() => setHidden(true)}>{t('updates.onQuit')}</Button>
            <Button size="sm" variant="primary" onClick={restart}>{t('updates.restartNow')}</Button>
          </>
        }
      />
    );
  }
  if (s.status === 'installing') {
    return s.waiting ? (
      <Banner
        tone="plain"
        icon={CircleArrowUp}
        title={t('updates.waitingSync')}
        actions={<Button size="sm" variant="quiet" onClick={() => call(api['updates:cancelRestart']())}>{t('updates.cancelRestart')}</Button>}
      />
    ) : (
      <Banner tone="plain" icon={CircleArrowUp} title={t('updates.installing', v)} />
    );
  }
  if (s.status === 'error' && !s.manual) {
    return (
      <Banner
        tone="bad"
        title={t('updates.failed', v)}
        onDismiss={() => setHidden(true)}
        actions={
          <>
            {s.notesUrl && <Button size="sm" variant="quiet" onClick={() => openUrl(s.notesUrl)}>{t('updates.fromGithub')}</Button>}
            <Button size="sm" onClick={download}>{t('sync.retry')}</Button>
          </>
        }
      >
        {s.error}
      </Banner>
    );
  }
  return null;
}

/** Bottom of the sidebar, while the banner is hidden: the download's progress, or the restart still to do. */
export function UpdatePill() {
  const { t } = useTranslation();
  const s = useUpdateState();
  const [hidden, setHidden] = useHidden(s);
  if (!s?.version || !hidden) return null;
  const v = { version: s.version };
  const pill = 'flex w-full flex-col gap-1.5 rounded-[14px] border-0 px-3 py-2.5 text-left text-xs font-bold';
  const style = { background: 'color-mix(in srgb, var(--accent) 14%, var(--panel))', color: 'var(--text)' };
  if (s.status === 'downloading') {
    const p = s.progress ?? 0;
    return (
      <button type="button" className={pill} style={style} onClick={() => setHidden(false)}>
        <span>{t('updates.pillDownloading', { ...v, percent: percent(p) })}</span>
        <span className="block h-[3px] overflow-hidden rounded-full" style={{ background: 'var(--track)' }} aria-hidden="true">
          <span className="meter" style={{ transform: `scaleX(${p})` }} />
        </span>
      </button>
    );
  }
  if (s.status === 'ready' || s.status === 'opened') {
    const open = s.kind === 'open';
    return (
      <button type="button" className={pill} style={style} onClick={restart}>
        <span>{open ? t('updates.opened', v) : t('updates.pillReady', v)}</span>
        <span className="font-semibold text-muted">{open ? t('updates.openInstaller') : t('updates.restartNow')}</span>
      </button>
    );
  }
  return null;
}

/** Settings → Data and security: the version, "check now" and the automatic-check switch. */
export function UpdateSettings({ version }: { version: string }) {
  const { t } = useTranslation();
  const s = useUpdateState();
  const settings = useApi('settings:get', []);
  const update = useApiMutation('settings:update');
  const check = useApiMutation('updates:check');
  const available = useApi('updates:state', []);
  if (available.data === null) return null; // this build has no update source
  const checking = s?.status === 'checking' || check.isPending;
  const v = { version: s?.version };
  const status =
    s?.status === 'available' || s?.status === 'error' && !s.manual
      ? t('updates.available', v)
      : s?.status === 'downloading'
        ? `${t('updates.downloading', v)} · ${percent(s.progress ?? 0)}`
        : s?.status === 'ready' || s?.status === 'opened'
          ? s.kind === 'open' ? t('updates.opened', v) : t('updates.willInstall', v)
          : s?.status === 'installing'
            ? t('updates.installing', v)
            : s?.status === 'none' && s.checkedAt
              ? t('updates.upToDate', { when: dayTime(s.checkedAt, { inline: true }) })
              : s?.status === 'error' && s.manual
                ? t('updates.checkFailed', { error: s.error })
                : null;
  const action =
    s?.status === 'available' || (s?.status === 'error' && !s.manual) ? (
      <Button variant="primary" onClick={download}>{t('updates.download')}</Button>
    ) : s?.status === 'downloading' ? (
      <Button onClick={() => call(api['updates:cancel']())}>{t('common.cancel')}</Button>
    ) : s?.status === 'ready' || s?.status === 'opened' ? (
      <Button variant="primary" onClick={restart}>{s.kind === 'open' ? t('updates.openInstaller') : t('updates.restartNow')}</Button>
    ) : s?.status === 'installing' ? null : (
      <Button disabled={checking} onClick={() => check.mutate([])}>
        {checking && <span className="spin" aria-hidden="true" />}
        {t('updates.checkNow')}
      </Button>
    );
  return (
    <>
      <div className="setrow">
        <div className="grow">
          <div className="t">{t('updates.title')}</div>
          <p className="d" style={s?.status === 'error' && s.manual ? { color: 'var(--danger)' } : undefined}>
            {status ?? t('updates.current', { version })}
          </p>
        </div>
        {action}
      </div>
      <div className="setrow">
        <div className="grow">
          <div className="t">{t('updates.auto')}</div>
          <p className="d">{t('updates.autoHint')}</p>
        </div>
        <Switch checked={settings.data?.checkUpdates ?? true} onChange={(v) => update.mutate([{ checkUpdates: v }])} label={t('updates.auto')} />
      </div>
    </>
  );
}
