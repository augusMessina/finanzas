import { describe, expect, it } from 'vitest';
import { DEFAULT_CALLBACK_URL, isValidCallbackUrl } from '../src/shared/callback-url.ts';
import { channels } from '../src/shared/ipc.ts';

describe('callback URL', () => {
  it('accepts https anywhere and http only on this computer', () => {
    expect(isValidCallbackUrl(DEFAULT_CALLBACK_URL)).toBe(true);
    expect(isValidCallbackUrl('https://bank.example.org/finanzas/callback')).toBe(true);
    expect(isValidCallbackUrl('http://localhost:8788/callback')).toBe(true);
    expect(isValidCallbackUrl('http://127.0.0.1/callback')).toBe(true);
    expect(isValidCallbackUrl('http://example.org/callback')).toBe(false);
    expect(isValidCallbackUrl('finanzas://callback')).toBe(false);
    expect(isValidCallbackUrl('https://user:pw@example.org/callback')).toBe(false);
    expect(isValidCallbackUrl('https://example.org/callback#x')).toBe(false);
    expect(isValidCallbackUrl('example.org/callback')).toBe(false);
    expect(isValidCallbackUrl(`https://example.org/${'a'.repeat(500)}`)).toBe(false);
  });

  it('settings:update only takes a valid URL, or null for the default', () => {
    const schema = channels['settings:update'];
    expect(schema.safeParse([{ callbackUrl: 'https://example.org/callback' }]).success).toBe(true);
    expect(schema.safeParse([{ callbackUrl: null }]).success).toBe(true);
    expect(schema.safeParse([{ callbackUrl: 'http://example.org/callback' }]).success).toBe(false);
  });
});
