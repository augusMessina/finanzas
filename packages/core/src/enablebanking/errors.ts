/** Error returned by the Enable Banking API (or a transport failure talking to it). */
export class EnableBankingError extends Error {
  override readonly name = 'EnableBankingError';
  constructor(
    message: string,
    /** HTTP status, or 0 for network/timeout errors. */
    readonly status: number,
    /** Enable Banking error code, e.g. ASPSP_RATE_LIMIT_EXCEEDED, EXPIRED_SESSION. */
    readonly code?: string,
    readonly detail?: unknown,
  ) {
    super(message);
  }

  get isRateLimit(): boolean {
    return this.status === 429 || this.code === 'ASPSP_RATE_LIMIT_EXCEEDED';
  }

  /** The consent/session is no longer usable: the user must reconnect. */
  get isSessionDead(): boolean {
    const c = this.code ?? '';
    return (
      /SESSION/.test(c) && /(EXPIRED|CLOSED|REVOKED|INVALID|CANCELLED)/.test(c)
    ) || c === 'ACCOUNT_DOES_NOT_EXIST' || c === 'EXPIRED_ACCESS' || c === 'REVOKED_ACCESS';
  }

  get isWrongPeriod(): boolean {
    return this.code === 'WRONG_TRANSACTIONS_PERIOD';
  }

  /** Worth retrying soon (network glitch, 5xx). */
  get isTransient(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}
