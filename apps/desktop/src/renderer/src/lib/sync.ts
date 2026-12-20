import { createContext, useContext } from 'react';
import type { SyncState } from '../../../shared/ipc.ts';

export const SyncContext = createContext<SyncState | null>(null);
export const useSyncState = () => useContext(SyncContext);

/** Connections whose last sync failed (not expired: those show as consent warnings). */
export const failedConnections = (s: SyncState | null) => (s?.running ? [] : (s?.lastResults ?? []).filter((r) => r.status === 'error'));
