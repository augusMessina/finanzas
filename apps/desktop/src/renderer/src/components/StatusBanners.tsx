import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { ConsentWarning } from '@finanzas/core';
import { api } from '../lib/api.ts';
import { date, time } from '../lib/format.ts';
import { useDismissed } from '../lib/hooks.ts';
import { failedConnections, useSyncState } from '../lib/sync.ts';
import { BackupBanner } from './Backup.tsx';
import { Banner, BannerGroup, Button } from './ui.tsx';

/** Consent, sync and backup reminders above the Resumen content. Only shown when something needs doing. */
export function StatusBanners({ warnings }: { warnings: ConsentWarning[] }) {
  const state = useSyncState();
  const failed = failedConnections(state);
  return (
    <BannerGroup>
      {warnings.map((w) => (
        <ConsentBanner key={w.connectionId} w={w} />
      ))}
      {failed.map((f) => (
        <FailedBanner key={f.connectionId} id={f.connectionId} name={f.aspspName} next={state?.nextAutoSyncAt ?? null} />
      ))}
      <BackupBanner />
    </BannerGroup>
  );
}

function ConsentBanner({ w }: { w: ConsentWarning }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [hidden, hide] = useDismissed(`consent:${w.connectionId}:${w.status}`);
  if (hidden) return null;
  const reconnect = (
    <Button size="sm" variant="primary" onClick={() => navigate(`/cuentas?reconectar=${encodeURIComponent(w.aspspName)}`)}>
      {t('banners.reconnect')}
    </Button>
  );
  if (w.status === 'expired') {
    return (
      <Banner
        tone="bad"
        title={w.validUntil ? t('banners.expiredOn', { bank: w.aspspName, date: date(w.validUntil) }) : t('banners.expired', { bank: w.aspspName })}
        actions={reconnect}
      />
    );
  }
  return (
    <Banner
      title={w.daysLeft === 0 ? t('banners.expiresToday', { bank: w.aspspName }) : t('banners.expiresIn', { bank: w.aspspName, count: w.daysLeft })}
      actions={reconnect}
      onDismiss={hide}
    >
      {t('banners.expiresBody')}
    </Banner>
  );
}

function FailedBanner({ id, name, next }: { id: string; name: string; next: string | null }) {
  const { t } = useTranslation();
  const [hidden, hide] = useDismissed(`failed:${id}:${next}`);
  if (hidden) return null;
  return (
    <Banner
      tone="bad"
      title={t('banners.failed', { bank: name })}
      onDismiss={hide}
      actions={
        <Button size="sm" onClick={() => void api['sync:now']({ connectionIds: [id] }).catch(() => undefined)}>
          {t('banners.retryNow')}
        </Button>
      }
    >
      {next ? t('banners.failedBodyRetry', { time: time(next) }) : t('banners.failedBody')}
    </Banner>
  );
}
