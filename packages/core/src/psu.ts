import type { PsuHeaders } from './enablebanking/types.ts';

export interface PsuContext {
  /** The user's public IP address. Many banks require it to treat the request as "user present". */
  ip?: string;
  userAgent?: string;
  acceptLanguage?: string;
}

/** Builds PSU headers for a user-initiated sync. Banks then don't count it against the ~4/day limit. */
export function buildPsuHeaders(ctx: PsuContext): PsuHeaders {
  const h: PsuHeaders = {};
  if (ctx.ip) h['Psu-Ip-Address'] = ctx.ip;
  if (ctx.userAgent) h['Psu-User-Agent'] = ctx.userAgent;
  h['Psu-Accept-Language'] = ctx.acceptLanguage ?? 'es-ES,es;q=0.9';
  return h;
}

/**
 * Looks up the public IP via Cloudflare's trace endpoint (no account or identity sent; it only
 * sees the connecting IP, like any website). Returns undefined on any failure.
 */
export async function detectPublicIp(fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const res = await fetchImpl('https://www.cloudflare.com/cdn-cgi/trace', {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    const m = /^ip=(.+)$/m.exec(await res.text());
    return m?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}
