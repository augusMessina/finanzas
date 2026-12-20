import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api.ts';
import { Button, InlineError } from './ui.tsx';

/**
 * "Importar base de datos…": main shows the file picker and a native confirmation, replaces the
 * data (keeping a copy of the current one) and restarts the app.
 */
export function ImportDatabaseButton({ label, variant }: { label?: string; variant?: 'quiet' }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await api['data:import']()) setRestarting(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button variant={variant} disabled={busy || restarting} onClick={() => void run()}>
        {(busy || restarting) && <span className="spin" aria-hidden="true" />}
        {restarting ? t('importDb.restarting') : (label ?? t('importDb.button'))}
      </Button>
      <InlineError error={error} />
    </div>
  );
}
