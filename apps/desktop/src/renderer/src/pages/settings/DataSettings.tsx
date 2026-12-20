import { useExportBackup } from '../../components/Backup.tsx';
import { AskAiButton } from '../../components/AskAi.tsx';
import { ImportDatabaseButton } from '../../components/ImportDatabase.tsx';
import { UpdateSettings } from '../../components/Updates.tsx';
import { PriceKeySettings } from '../../components/PriceKey.tsx';
import { CallbackUrlEditor } from '../../components/CallbackUrl.tsx';
import { Button, Confirm, ErrorBox, InlineError } from '../../components/ui.tsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api, useApi, useApiMutation } from '../../lib/api.ts';
import { dayTime, decimal } from '../../lib/format.ts';

export function DataSettings() {
  const { t } = useTranslation();
  const info = useApi('app:info', []);
  const secrets = useApi('secrets:status', []);
  const test = useApiMutation('secrets:test');
  const clear = useApiMutation('secrets:clear');
  const [clearing, setClearing] = useState(false);
  const count = useApi('transactions:list', [{ limit: 1 }]);
  const connections = useApi('connections:list', []);
  const accounts = (connections.data ?? []).reduce((s, c) => s + c.accounts.length, 0);
  const status = useApi('backup:status', []);
  const exportBackup = useExportBackup();
  const openFolder = () =>
    void api['data:openFolder']().catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)));
  const exportCsv = async () => {
    try {
      const r = await api['transactions:exportCsv']({});
      if (r) toast.success(t('transactions.exported', { count: r.count }), { description: r.path });
    } catch (e) {
      toast.error(t('transactions.exportFailed'), { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const exportForAi = async () => {
    try {
      const r = await api['data:exportForAi']();
      if (r) toast.success(t('settings.data.aiSaved'), { description: `${t('common.transactions', { count: r.count })} · ${r.path}` });
    } catch (e) {
      toast.error(t('transactions.exportFailed'), { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="flex max-w-[880px] min-w-0 flex-col gap-4">
      <ErrorBox error={info.error ?? secrets.error} />
      <section className="card" aria-labelledby="dt-t">
        <h2 id="dt-t" className="h2">{t('settings.data.title')}</h2>
        <div className="setrow">
          <div className="grow flex flex-col gap-1.5">
            <div className="t">{t('settings.data.folder')}</div>
            <div className="num truncate rounded-[10px] bg-panel2 px-3 py-2 text-[13px] font-semibold" title={info.data?.dataPath}>{info.data?.dataPath ?? '…'}</div>
          </div>
          <Button onClick={openFolder}>{t('settings.data.openFolder')}</Button>
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.database')}</div>
            <p className="d num">
              {count.data ? t('common.transactions', { count: count.data.total }) : '…'} · {t('main.import.accounts', { count: accounts })}
            </p>
          </div>
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.importTitle')}</div>
            <p className="d">{t('settings.data.importBody')}</p>
          </div>
          <ImportDatabaseButton />
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.version')}</div>
            <p className="d num">{info.data ? `${info.data.version}${info.data.dev ? ` (${t('settings.data.dev')})` : ''}` : '…'}</p>
          </div>
        </div>
        {info.data && <UpdateSettings version={info.data.version} />}
      </section>

      <section className="card" aria-labelledby="bk-t">
        <h2 id="bk-t" className="h2">{t('settings.data.backupTitle')}</h2>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.lastBackup')}</div>
            {status.data?.last ? (
              <p className="d">
                {dayTime(status.data.last.at)} · <span className="num">{decimal(status.data.last.bytes / 1_048_576)} MB</span>
                <span className="block truncate" title={status.data.last.path}>{status.data.last.path}</span>
              </p>
            ) : (
              <p className="d" style={status.data?.due ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>{t('settings.data.neverBackedUp')}</p>
            )}
          </div>
          <Button variant="primary" disabled={exportBackup.busy} onClick={() => void exportBackup.run()}>
            {exportBackup.busy && <span className="spin" aria-hidden="true" />}
            {t('settings.data.exportBackup')}
          </Button>
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.csvTitle')}</div>
            <p className="d">{t('settings.data.csvBody')}</p>
          </div>
          <Button onClick={() => void exportCsv()}>{t('settings.data.csvButton')}</Button>
        </div>
      </section>

      <section className="card" aria-labelledby="ai-t">
        <h2 id="ai-t" className="h2">{t('settings.data.aiTitle')}</h2>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('askAi.buttonNone')}</div>
            <p className="d">{t('settings.data.aiBody', { shortcut: /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V' })}</p>
          </div>
          <AskAiButton />
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.aiFileTitle')}</div>
            <p className="d">{t('settings.data.aiFileBody')}</p>
          </div>
          <Button onClick={() => void exportForAi()}>{t('settings.data.aiFileButton')}</Button>
        </div>
      </section>

      <section className="card" aria-labelledby="cr-t">
        <h2 id="cr-t" className="h2">{t('settings.data.credTitle')}</h2>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('onboarding.credentials.appId')}</div>
            <p className="d num">{secrets.data?.applicationId ?? '—'}</p>
          </div>
        </div>
        <CallbackUrlEditor />
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.privateKey')}</div>
            <p className="d" style={secrets.data && !secrets.data.strongEncryption ? { color: 'var(--warn)', fontWeight: 600 } : undefined}>
              {secrets.data?.strongEncryption === false ? t('settings.data.weakEncryption') : t('settings.data.encrypted')}
            </p>
          </div>
          <Button onClick={() => setClearing(true)}>{t('settings.data.changeCredentials')}</Button>
          <Confirm open={clearing} onOpenChange={setClearing} title={t('settings.data.clearTitle')} action={t('settings.data.clearButton')} onConfirm={() => clear.mutate([])}>
            {t('settings.data.confirmClear')}
          </Confirm>
        </div>
        <div className="setrow">
          <div className="grow">
            <div className="t">{t('settings.data.connection')}</div>
            {test.data && (
              <p className="d" style={{ color: test.data.ok ? 'var(--in)' : 'var(--danger)', fontWeight: 600 }}>
                {test.data.ok ? t('settings.data.connectionOk', { when: dayTime(new Date().toISOString(), { inline: true }) }) : test.data.error}
              </p>
            )}
          </div>
          <Button disabled={test.isPending} onClick={() => test.mutate([])}>
            {test.isPending && <span className="spin" aria-hidden="true" />}
            {t('settings.data.testConnection')}
          </Button>
        </div>
        <InlineError error={test.error ?? clear.error} />
      </section>
      <PriceKeySettings />
    </div>
  );
}
