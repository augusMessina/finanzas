import { channels, type Channel, type IpcResponse } from '../shared/ipc.ts';
import { localize } from '../shared/i18n/i18n.ts';
import type { Handlers } from './api.ts';

/** The bits of Electron's ipcMain / IpcMainInvokeEvent we use (keeps this testable). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: InvokeEvent, ...args: unknown[]) => Promise<unknown>): void;
}
export interface InvokeEvent {
  senderFrame: { url: string } | null;
}

/**
 * Registers one handler per channel. Each call is checked to come from our own window,
 * its arguments are validated against the channel's schema, and errors are returned as data
 * so the renderer gets the original message.
 */
export function registerIpc(
  ipc: IpcMainLike,
  handlers: Handlers,
  isTrustedUrl: (url: string) => boolean,
  onError: (channel: string, message: string) => void = () => {},
): void {
  for (const channel of Object.keys(channels) as Channel[]) {
    ipc.handle(channel, (event, ...raw) => invoke(channel, handlers, event, raw, isTrustedUrl, onError));
  }
}

export async function invoke(
  channel: Channel,
  handlers: Handlers,
  event: InvokeEvent,
  raw: unknown[],
  isTrustedUrl: (url: string) => boolean,
  onError: (channel: string, message: string) => void = () => {},
): Promise<IpcResponse<unknown>> {
  if (!event.senderFrame || !isTrustedUrl(event.senderFrame.url)) {
    return { ok: false, error: 'Untrusted origin' };
  }
  // Trailing `undefined`s from optional args are dropped so optional tuple items validate.
  while (raw.length && raw[raw.length - 1] === undefined) raw.pop();
  const parsed = channels[channel].safeParse(raw);
  if (!parsed.success) {
    const msg = `Invalid arguments for ${channel}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(args)'} ${i.message}`).join('; ')}`;
    onError(channel, msg);
    return { ok: false, error: msg };
  }
  try {
    const fn = handlers[channel] as (...args: unknown[]) => unknown;
    return { ok: true, data: await fn(...(parsed.data as unknown[])) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    onError(channel, msg);
    // Errors reach the user: in their language (core's coded errors are translated here).
    return { ok: false, error: localize(msg) };
  }
}
