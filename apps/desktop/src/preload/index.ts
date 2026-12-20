import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL_NAMES, EVENT_NAMES, type EventName } from '../shared/channel-names.ts';

type Response = { ok: true; data: unknown } | { ok: false; error: string };

/**
 * Exposes `window.api`: one async method per IPC channel plus `on(event, listener)`.
 * No Node or Electron objects leak into the renderer.
 */
const api: Record<string, unknown> = {};
for (const channel of CHANNEL_NAMES) {
  api[channel] = async (...args: unknown[]) => {
    const res = (await ipcRenderer.invoke(channel, ...args)) as Response;
    if (!res.ok) throw new Error(res.error);
    return res.data;
  };
}
api.on = (event: EventName, listener: (payload: unknown) => void) => {
  if (!EVENT_NAMES.includes(event)) throw new Error(`Unknown event ${event}`);
  const wrapped = (_e: unknown, payload: unknown) => listener(payload);
  ipcRenderer.on(`event:${event}`, wrapped);
  return () => {
    ipcRenderer.removeListener(`event:${event}`, wrapped);
  };
};

contextBridge.exposeInMainWorld('api', api);
