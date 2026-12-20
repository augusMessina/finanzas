import { parseCallbackInput, type CallbackParams } from '@finanzas/core';

export const PROTOCOL = 'finanzas';

/** Finds a `finanzas://…` URL among process arguments (Windows/Linux pass deep links via argv). */
export function findDeepLink(argv: readonly string[]): string | null {
  return argv.find((a) => a.toLowerCase().startsWith(`${PROTOCOL}://`)) ?? null;
}

/** `finanzas://callback?code=…&state=…` → callback params; anything else → null. */
export function parseDeepLink(url: string): CallbackParams | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${PROTOCOL}:`) return null;
  // `finanzas://callback?…` parses with host "callback"; tolerate `finanzas:///callback` too.
  const target = (u.host || u.pathname.replace(/^\/+/, '')).replace(/\/+$/, '').toLowerCase();
  if (target !== 'callback') return null;
  const params = parseCallbackInput(u.search);
  return params.code || params.error ? params : null;
}
