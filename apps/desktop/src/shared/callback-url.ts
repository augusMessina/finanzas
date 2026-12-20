/** The bank callback page every install uses unless the user hosts their own. */
export const DEFAULT_CALLBACK_URL = 'https://finanzas.augustomessina.dev/callback';

/**
 * A callback URL the app accepts: https, or http on this computer (for testing a self-hosted
 * page locally). It must also be registered on the user's Enable Banking application.
 */
export function isValidCallbackUrl(value: string): boolean {
  if (value.length > 500) return false;
  try {
    const u = new URL(value);
    if (u.username || u.password || u.hash) return false;
    if (u.protocol === 'https:') return !!u.hostname;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}
