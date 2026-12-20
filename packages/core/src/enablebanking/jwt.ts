import { importPKCS8, SignJWT, type CryptoKey } from 'jose';
import { createPrivateKey } from 'node:crypto';

export const JWT_MAX_TTL_SECONDS = 86_400;

export interface JwtSignerOptions {
  applicationId: string;
  /** PEM private key (PKCS#1 "RSA PRIVATE KEY" or PKCS#8 "PRIVATE KEY"). */
  privateKeyPem: string;
  /** Token lifetime, capped at 24h. Default 1h. */
  ttlSeconds?: number;
  now?: () => number;
}

/** Signs Enable Banking API JWTs and caches the token until shortly before expiry. */
export class JwtSigner {
  private keyPromise: Promise<CryptoKey>;
  private cached?: { token: string; exp: number };
  private readonly ttl: number;
  private readonly now: () => number;
  /** Server time minus local time, in ms. Corrects for a wrong PC clock (e.g. dual-boot UTC/local RTC). */
  private offsetMs = 0;

  constructor(private readonly opts: JwtSignerOptions) {
    this.ttl = Math.min(opts.ttlSeconds ?? 3600, JWT_MAX_TTL_SECONDS);
    this.now = opts.now ?? (() => Date.now());
    this.keyPromise = importKey(opts.privateKeyPem);
  }

  /**
   * Aligns token timestamps with the server's clock. Skew under a minute is ignored (normal
   * network/rounding noise); a change in offset drops the cached token.
   */
  setServerTime(serverMs: number, localMs = this.now()): void {
    const measured = serverMs - localMs;
    const next = Math.abs(measured) < 60_000 ? 0 : measured;
    if (Math.abs(next - this.offsetMs) < 60_000) return;
    this.offsetMs = next;
    this.cached = undefined;
  }

  get clockOffsetMs(): number {
    return this.offsetMs;
  }

  async token(): Promise<string> {
    const nowSec = Math.floor((this.now() + this.offsetMs) / 1000);
    if (this.cached && this.cached.exp - nowSec > 300) return this.cached.token;
    const key = await this.keyPromise;
    const exp = nowSec + this.ttl;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: this.opts.applicationId })
      .setIssuer('enablebanking.com')
      .setAudience('api.enablebanking.com')
      .setIssuedAt(nowSec)
      .setExpirationTime(exp)
      .sign(key);
    this.cached = { token, exp };
    return token;
  }
}

/** Accepts both PKCS#1 and PKCS#8 PEMs (Enable Banking hands out either depending on how the key was made). */
async function importKey(pem: string): Promise<CryptoKey> {
  const pkcs8 = createPrivateKey(pem).export({ format: 'pem', type: 'pkcs8' }).toString();
  return importPKCS8(pkcs8, 'RS256');
}
