import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { i18n } from '../../../shared/i18n/i18n.ts';
import { api, useApi } from '../lib/api.ts';
import { date } from '../lib/format.ts';
import { useDismissed } from '../lib/hooks.ts';
import { Banner, Button } from './ui.tsx';

/** "Exportar copia…": main shows the save dialog and writes a consistent copy of the database. */
export function useExportBackup() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const status = await api['backup:export']();
      if (status?.last) {
        toast.success(i18n.t('backup.saved'), { description: status.last.path });
        void qc.invalidateQueries({ queryKey: ['backup:status'] });
      }
    } catch (e) {
      toast.error(i18n.t('backup.saveFailed'), { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

/** Resumen reminder when the last backup (or first use, if none) is 30+ days old. */
export function BackupBanner() {
  const { t } = useTranslation();
  const status = useApi('backup:status', []);
  const backup = useExportBackup();
  const [hidden, hide] = useDismissed('backup-reminder');
  const s = status.data;
  if (!s?.due || hidden) return null;
  return (
    <Banner
      tone="plain"
      title={s.last ? t('backup.daysSince', { count: s.daysSince ?? 0 }) : t('backup.never')}
      onDismiss={hide}
      actions={
        <Button size="sm" variant="primary" disabled={backup.busy} onClick={() => void backup.run()}>
          {backup.busy && <span className="spin" aria-hidden="true" />}
          {t('backup.backUpNow')}
        </Button>
      }
    >
      {s.last ? t('backup.lastWas', { date: date(s.last.at) }) : t('backup.neverBody')}
    </Banner>
  );
}
