import { useTranslation } from 'react-i18next';
import { localize } from '../../../../shared/i18n/i18n.ts';
import { ErrorBox, Seg, Skel } from '../../components/ui.tsx';
import { useApi, useApiMutation } from '../../lib/api.ts';
import { dayTime, time } from '../../lib/format.ts';
import { useAccountLabels } from '../../lib/hooks.ts';
import type { AUTO_SYNC_OPTIONS } from '../../../../shared/ipc.ts';

type Hours = (typeof AUTO_SYNC_OPTIONS)[number];

export function SyncSettings() {
  const { t } = useTranslation();
  const settings = useApi('settings:get', []);
  const update = useApiMutation('settings:update');
  const state = useApi('sync:state', []);
  const log = useApi('syncLog:list', [100]);
  const hours = settings.data?.autoSyncHours ?? 6;
  const labels = useAccountLabels();

  return (
    <section className="card" aria-labelledby="s-t">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="s-t" className="h2">{t('settings.nav.sync')}</h2>
          <p className="m-0 mt-0.5 text-[13px] text-muted">
            {hours === 0 ? t('settings.sync.manual') : state.data?.nextAutoSyncAt ? t('settings.sync.next', { time: time(state.data.nextAutoSyncAt) }) : null}
          </p>
        </div>
        <Seg<Hours>
          label={t('settings.sync.autoLabel')}
          value={hours}
          onChange={(v) => update.mutate([{ autoSyncHours: v }])}
          options={[
            { value: 0, label: t('settings.sync.off') },
            { value: 3, label: t('settings.sync.every', { hours: 3 }) },
            { value: 6, label: t('settings.sync.every', { hours: 6 }) },
            { value: 12, label: t('settings.sync.every', { hours: 12 }) },
          ]}
        />
      </div>
      <ErrorBox error={log.error ?? update.error} onRetry={() => void log.refetch()} />
      <div className="log thead">
        <span>{t('settings.sync.col.time')}</span>
        <span>{t('settings.sync.col.bank')}</span>
        <span>{t('settings.sync.col.account')}</span>
        <span>{t('settings.sync.col.result')}</span>
        <span className="text-right">{t('settings.sync.col.new')}</span>
      </div>
      <hr className="hr" />
      {log.isLoading && Array.from({ length: 5 }, (_, i) => <Skel key={i} h={14} style={{ margin: '12px 4px' }} />)}
      {log.data?.length === 0 && <p className="m-0 py-4 text-[13px] text-muted">{t('settings.sync.empty')}</p>}
      {log.data?.map((l) => {
        const ok = l.status === 'ok';
        const message = l.message ? localize(l.message) : null;
        const result = ok ? t('settings.sync.ok') : l.status === 'skipped' ? `${t('settings.sync.skipped')}${message ? ` · ${message}` : ''}` : (message ?? t('settings.sync.error'));
        return (
          <div key={l.id} className="log">
            <span className="num font-semibold text-muted">{dayTime(l.startedAt)}</span>
            <span className="truncate font-semibold">{l.aspspName ?? '—'}</span>
            <span className="truncate text-muted">{(l.accountId && labels.get(l.accountId)?.label) ?? l.accountName ?? '—'}</span>
            <span className={`truncate font-semibold ${l.status === 'error' ? 'text-danger' : ''}`} title={result}>
              {result}
              {l.mode === 'background' && <span className="font-medium text-muted"> · {t('settings.sync.automatic')}</span>}
            </span>
            <span className="num text-right font-bold">{ok ? l.newCount : '—'}</span>
          </div>
        );
      })}
    </section>
  );
}
