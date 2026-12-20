import type { ConnectionSyncResult, SyncMode } from '@finanzas/core';
import type { SyncState } from '../shared/ipc.ts';

export interface SchedulerDeps {
  /** Runs a sync. `present` = user-initiated (sends PSU headers), `background` = scheduled. */
  run(mode: SyncMode, connectionIds?: string[]): Promise<ConnectionSyncResult[]>;
  /** 0 disables automatic syncs. */
  intervalHours(): number;
  onState(state: SyncState): void;
  /** Last sync before this app session (from the database), so timing survives restarts. */
  lastFinishedAt?: string | null;
  now?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Serializes syncs and schedules automatic ones.
 *
 * - A full sync requested while another full sync runs joins it instead of starting a second one.
 * - A sync for specific connections (e.g. right after linking a bank, when the full history is only
 *   available once) always runs, after whatever is in flight.
 * - The next automatic sync is scheduled `intervalHours` after the last one finished.
 */
export class SyncScheduler {
  private chain: Promise<unknown> = Promise.resolve();
  private inflightFull: Promise<ConnectionSyncResult[]> | null = null;
  private running = 0;
  private timer: unknown = null;
  private stopped = false;
  private state: SyncState = { running: false, startedAt: null, lastFinishedAt: null, lastResults: [], nextAutoSyncAt: null };
  private readonly now: () => Date;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? (() => new Date());
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.state = { ...this.state, lastFinishedAt: deps.lastFinishedAt ?? null };
  }

  getState(): SyncState {
    return this.state;
  }

  /** Initial sync on app start (user is present). */
  start(): Promise<ConnectionSyncResult[]> {
    this.stopped = false;
    return this.sync('present');
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
  }

  /** "Sincronizar" button or post-link sync. */
  sync(mode: SyncMode, connectionIds?: string[]): Promise<ConnectionSyncResult[]> {
    if (!connectionIds && this.inflightFull) return this.inflightFull;
    const job = this.chain.then(() => this.execute(mode, connectionIds));
    this.chain = job.catch(() => undefined);
    if (!connectionIds) {
      this.inflightFull = job;
      job.finally(() => {
        if (this.inflightFull === job) this.inflightFull = null;
      }).catch(() => undefined);
    }
    return job;
  }

  /** Re-plan the automatic sync (e.g. after the interval setting changed). */
  reschedule(): void {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    const hours = this.deps.intervalHours();
    if (this.stopped || hours <= 0) {
      this.update({ nextAutoSyncAt: null });
      return;
    }
    const base = this.state.lastFinishedAt ? new Date(this.state.lastFinishedAt) : this.now();
    const at = new Date(base.getTime() + hours * 3_600_000);
    const delay = Math.max(at.getTime() - this.now().getTime(), 60_000);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.sync('background');
    }, delay);
    this.update({ nextAutoSyncAt: new Date(this.now().getTime() + delay).toISOString() });
  }

  private async execute(mode: SyncMode, connectionIds?: string[]): Promise<ConnectionSyncResult[]> {
    this.running++;
    this.update({ running: true, startedAt: this.now().toISOString() });
    try {
      const results = await this.deps.run(mode, connectionIds);
      this.update({ lastResults: mergeResults(this.state.lastResults, results, !connectionIds) });
      return results;
    } finally {
      this.running--;
      this.update({ running: this.running > 0, lastFinishedAt: this.now().toISOString() });
      this.reschedule();
    }
  }

  private update(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onState(this.state);
  }
}

/** A partial sync replaces only the results of the connections it touched. */
function mergeResults(prev: ConnectionSyncResult[], next: ConnectionSyncResult[], full: boolean): ConnectionSyncResult[] {
  if (full) return next;
  const ids = new Set(next.map((r) => r.connectionId));
  return [...prev.filter((r) => !ids.has(r.connectionId)), ...next];
}
