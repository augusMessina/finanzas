import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { i18n } from '../shared/i18n/i18n.ts';

/** Abstraction over Electron's (async) safeStorage so the store is testable without Electron. */
export interface Encryptor {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  /** `reEncrypt`: the OS rotated keys; store the value again. */
  decrypt(encrypted: Buffer): Promise<{ result: string; reEncrypt: boolean }>;
  /** False when the OS offers no real keyring (Linux "basic_text"): data is only obfuscated. */
  isStrong(): boolean;
}

export interface Secrets {
  applicationId: string;
  privateKeyPem: string;
}

interface FileFormat {
  v: 1;
  data: string;
}

/**
 * A small JSON value encrypted with the OS keychain (DPAPI on Windows, Keychain on macOS,
 * libsecret/kwallet on Linux) in its own file. Never logged, never returned outside main.
 */
export class EncryptedFile<T> {
  private cache: T | null = null;
  private available = false;

  constructor(
    private readonly file: string,
    private readonly enc: Encryptor,
    private readonly isComplete: (value: T) => boolean,
  ) {}

  /** Decrypts the stored value once at startup; afterwards `current()` is synchronous. */
  async init(): Promise<T | null> {
    this.available = await this.enc.isAvailable();
    this.cache = null;
    if (!existsSync(this.file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as FileFormat;
      const { result, reEncrypt } = await this.enc.decrypt(Buffer.from(parsed.data, 'base64'));
      const s = JSON.parse(result) as T;
      if (!this.isComplete(s)) return null;
      this.cache = s;
      if (reEncrypt) await this.save(s);
    } catch {
      // Unreadable (e.g. copied from another machine/user): treat as not configured.
      this.cache = null;
    }
    return this.cache;
  }

  /** Dev only: use a value without persisting it (e.g. from the CLI's .env). */
  useTransient(value: T): void {
    this.validate(value);
    this.cache = value;
  }

  current(): T | null {
    return this.cache;
  }

  async save(value: T): Promise<void> {
    if (!this.available && !(this.available = await this.enc.isAvailable())) {
      throw new Error(i18n.t('errors.secrets.noEncryption'));
    }
    this.validate(value);
    const data = (await this.enc.encrypt(JSON.stringify(value))).toString('base64');
    const body: FileFormat = { v: 1, data };
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
    renameSync(tmp, this.file);
    this.cache = value;
  }

  clear(): void {
    rmSync(this.file, { force: true });
    this.cache = null;
  }

  isStrong(): boolean {
    return this.available && this.enc.isStrong();
  }

  /** Throws a user-facing error for a value that can't work. */
  protected validate(_value: T): void {}
}

/** The Enable Banking credentials. */
export class SecretStore extends EncryptedFile<Secrets> {
  constructor(file: string, enc: Encryptor) {
    super(file, enc, (s) => !!s.applicationId && !!s.privateKeyPem);
  }

  protected override validate(s: Secrets): void {
    validatePrivateKey(s.privateKeyPem);
  }
}

export interface PriceKey {
  apiKey: string;
}

/**
 * The user's own key for the price source (EODHD), kept apart from the bank credentials. A key
 * from the environment (EODHD_API_KEY) wins over the stored one, which stays as it was, and
 * can't be changed from the app.
 */
export class PriceKeyStore extends EncryptedFile<PriceKey> {
  private envKey: PriceKey | null = null;

  constructor(file: string, enc: Encryptor) {
    super(file, enc, (s) => !!s.apiKey);
  }

  useEnv(apiKey: string | undefined): void {
    this.envKey = apiKey?.trim() ? { apiKey: apiKey.trim() } : null;
  }

  fromEnv(): boolean {
    return this.envKey != null;
  }

  override current(): PriceKey | null {
    return this.envKey ?? super.current();
  }

  override async save(value: PriceKey): Promise<void> {
    this.refuseIfEnv();
    await super.save(value);
  }

  override clear(): void {
    this.refuseIfEnv();
    super.clear();
  }

  private refuseIfEnv(): void {
    if (this.envKey) throw new Error(i18n.t('errors.prices.fromEnv'));
  }
}

/** Throws a user-facing error unless `pem` is an RSA private key Enable Banking can use. */
export function validatePrivateKey(pem: string): void {
  if (!/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(pem)) {
    throw new Error(i18n.t('errors.secrets.notPem'));
  }
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new Error(i18n.t('errors.secrets.unreadable'));
  }
  if (key.asymmetricKeyType !== 'rsa') throw new Error('La clave debe ser RSA.');
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (bits < 2048) throw new Error(`La clave es demasiado corta (${bits} bits).`);
}

/** "1234abcd-0000-…-0000000000ef" → "1234…00ef". */
export function maskId(id: string): string {
  return id.length <= 8 ? '••••' : `${id.slice(0, 4)}…${id.slice(-4)}`;
}
