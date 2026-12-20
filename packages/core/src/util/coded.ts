/**
 * Messages that the app translates. core has no translations (the desktop app does), so a
 * message meant for the user travels as an encoded key + params inside a plain string: it fits
 * Error.message and the sync log's message column, and older plain-text rows still read fine.
 * Bank error texts stay as they come.
 */

export type MessageParams = Record<string, string | number>;
export interface CodedMessage {
  key: string;
  params?: MessageParams;
}

const PREFIX = 'i18n:';

export function coded(key: string, params?: MessageParams): string {
  return PREFIX + JSON.stringify(params ? { key, params } : { key });
}

/** The key and params of a coded() string, or null for plain text. */
export function decodeMessage(text: string): CodedMessage | null {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const v = JSON.parse(text.slice(PREFIX.length)) as CodedMessage;
    return typeof v.key === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** An error whose message the app shows translated. */
export class CodedError extends Error {
  constructor(
    readonly key: string,
    readonly params?: MessageParams,
  ) {
    super(coded(key, params));
    this.name = 'CodedError';
  }
}
