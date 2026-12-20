import { eq } from 'drizzle-orm';
import type { Db } from './db/client.ts';
import { settings } from './db/schema.ts';

/** Small key/value store for app preferences and state (JSON values). */
export function getSetting<T>(db: Db, key: string): T | undefined {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  return row ? (row.value as T) : undefined;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}
