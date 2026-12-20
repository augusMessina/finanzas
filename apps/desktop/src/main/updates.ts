import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { UpdateState } from '../shared/ipc.ts';

/**
 * "A new version is available" and its update, from the project's GitHub Releases. The user
 * starts the download; the restart is theirs too ("Restart now"), or it happens when they quit.
 * No code signing needed, so it works on every system, each in its own way:
 * - Windows: runs the new installer silently; it replaces the app (and starts it again on "Restart now").
 * - Linux AppImage: replaces the AppImage file as soon as it's downloaded; the next start is the new one.
 * - Linux .deb and macOS: open the downloaded .deb / .dmg for the user to finish.
 */

export interface ReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
  /** "sha256:…", present on assets uploaded since mid-2025. */
  digest?: string | null;
}
export interface Release {
  tag_name: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  assets: ReleaseAsset[];
}

export type InstallKind = 'installer' | 'appimage' | 'open';

/** 1.2.10 > 1.2.9; a pre-release (1.2.0-dev.3) is older than its release. Non-versions compare as equal. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(v.trim());
    return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null } : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i]! - y.nums[i]!;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/** The file this install needs from a release, and how to install it; null if there's none. */
export function pickAsset(
  assets: ReleaseAsset[],
  target: { platform: NodeJS.Platform; arch: string; appImage: boolean },
): { asset: ReleaseAsset; kind: InstallKind } | null {
  const find = (re: RegExp) => assets.find((a) => re.test(a.name));
  const arch = target.arch === 'arm64' ? 'arm64' : 'x64';
  let asset: ReleaseAsset | undefined;
  let kind: InstallKind = 'open';
  if (target.platform === 'win32') {
    asset = find(/^Finanzas-Setup-[\w.-]+\.exe$/);
    kind = 'installer';
  } else if (target.platform === 'darwin') {
    asset = find(new RegExp(`^Finanzas-[\\w.-]+-mac-${arch}\\.dmg$`));
  } else if (target.platform === 'linux') {
    if (target.appImage) {
      asset = find(new RegExp(`^Finanzas-[\\w.-]+-linux-${arch === 'x64' ? 'x86_64' : 'arm64'}\\.AppImage$`));
      kind = 'appimage';
    } else {
      asset = find(new RegExp(`^Finanzas-[\\w.-]+-linux-${arch === 'x64' ? 'amd64' : 'arm64'}\\.deb$`));
    }
  }
  return asset ? { asset, kind } : null;
}

/** Downloads only come from GitHub (release assets redirect to githubusercontent.com). */
export function isTrustedDownload(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com'));
  } catch {
    return false;
  }
}

export interface UpdateDeps {
  /** "owner/name" of the GitHub repository; empty disables update checks. */
  repo: string;
  currentVersion: string;
  platform: NodeJS.Platform;
  arch: string;
  /** Path of the running AppImage (process.env.APPIMAGE), if it is one. */
  appImagePath?: string;
  /** The system's temp folder: each download gets a new private folder in it. */
  tempDir: string;
  fetch: typeof fetch;
  /** Is checking turned on in Settings? */
  enabled(): boolean;
  /** The version the user chose to skip, if any. */
  skipped(): string | null;
  setSkipped(version: string): void;
  onState(state: UpdateState): void;
  /** Windows: start the installer detached (the caller quits, when it should). */
  runInstaller(path: string, args: string[]): void;
  /** AppImage: start the new file and quit. */
  relaunch(execPath: string): void;
  quit(): void;
  /** Is a bank sync running? "Restart now" waits for it to finish instead of cutting it. */
  syncing(): boolean;
  /** macOS / .deb: hand the file to the system. Resolves to an error message, or "" on success. */
  openFile(path: string): Promise<string>;
  now?: () => Date;
}

const CHECK_EVERY_MS = 12 * 3_600_000;
const SYNC_POLL_MS = 1_000;

export class UpdateManager {
  private state: UpdateState = { status: 'idle' };
  private release: Release | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The downloaded file, once the state is "ready". */
  private file: string | null = null;
  private abort: AbortController | null = null;
  /** The private folder of the last download. */
  private dir: string | null = null;

  constructor(private readonly deps: UpdateDeps) {}

  get available(): boolean {
    return !!this.deps.repo;
  }

  getState(): UpdateState {
    return this.state;
  }

  /** First check shortly after start, then every 12 hours while the app is open. */
  start(firstDelayMs = 15_000): void {
    this.stop();
    if (!this.available) return;
    const tick = () => {
      if (this.deps.enabled()) void this.check().catch(() => undefined);
      this.timer = setTimeout(tick, CHECK_EVERY_MS);
    };
    this.timer = setTimeout(tick, firstDelayMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Asks GitHub for the latest release. `manual` also reports "up to date" and errors. */
  async check(manual = false): Promise<UpdateState> {
    if (!this.available || this.busy()) return this.state;
    this.set({ status: 'checking', manual });
    try {
      const res = await this.deps.fetch(`https://api.github.com/repos/${this.deps.repo}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Finanzas' },
      });
      if (res.status === 404) return this.set({ status: 'none', manual, checkedAt: this.nowIso() });
      if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
      const release = (await res.json()) as Release;
      const version = release.tag_name.replace(/^v/, '');
      const pick = pickAsset(release.assets ?? [], { platform: this.deps.platform, arch: this.deps.arch, appImage: !!this.deps.appImagePath });
      if (release.draft || release.prerelease || compareVersions(version, this.deps.currentVersion) <= 0 || !pick) {
        this.release = null;
        return this.set({ status: 'none', manual, checkedAt: this.nowIso() });
      }
      this.release = release;
      return this.set({
        status: 'available',
        manual,
        version,
        notesUrl: release.html_url,
        kind: pick.kind,
        skipped: this.deps.skipped() === version,
        checkedAt: this.nowIso(),
      });
    } catch (e) {
      return this.set({ status: 'error', manual, error: e instanceof Error ? e.message : String(e), checkedAt: this.nowIso() });
    }
  }

  /** "Not now" for this version: no banner until a newer one comes out. */
  skip(): void {
    if (this.state.status !== 'available' || !this.state.version) return;
    this.deps.setSkipped(this.state.version);
    this.set({ ...this.state, skipped: true });
  }

  /** Downloads the update and checks it: "ready" when done. An AppImage is replaced right away. */
  async download(): Promise<UpdateState> {
    const release = this.release;
    const pick = release && pickAsset(release.assets, { platform: this.deps.platform, arch: this.deps.arch, appImage: !!this.deps.appImagePath });
    if (!release || !pick || this.busy() || this.state.status === 'ready') return this.state;
    const { asset, kind } = pick;
    const version = release.tag_name.replace(/^v/, '');
    const base = { version, notesUrl: release.html_url, kind, totalBytes: asset.size };
    const abort = new AbortController();
    this.abort = abort;
    try {
      if (!isTrustedDownload(asset.browser_download_url)) throw new Error('Untrusted download URL');
      this.set({ status: 'downloading', ...base, progress: 0 });
      const file = await this.fetchAsset(asset, abort.signal, (progress) => this.set({ status: 'downloading', ...base, progress }));
      if (kind === 'appimage') {
        // Renaming over the running file is safe: the running app keeps the old one open.
        const target = this.deps.appImagePath!;
        const next = join(dirname(target), `.${asset.name}.part`);
        await copyFile(file, next);
        await chmod(next, 0o755);
        await rename(next, target);
      }
      this.file = file;
      this.set({ status: 'ready', ...base });
    } catch (e) {
      if (abort.signal.aborted) this.set({ status: 'available', ...base, skipped: false });
      else this.set({ status: 'error', ...base, error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (this.abort === abort) this.abort = null;
    }
    return this.state;
  }

  /** Stops a download in progress: back to "available". */
  cancel(): void {
    this.abort?.abort();
  }

  /**
   * "Restart now" (or "Open installer" for .dmg / .deb). With a sync running it waits for it,
   * as "installing" with `waiting`, until it ends or the user cancels.
   */
  async restart(): Promise<UpdateState> {
    if (this.state.status !== 'ready' && this.state.status !== 'opened') return this.state;
    const file = this.file;
    const { status: _status, ...base } = this.state;
    if (!file) return this.state;
    try {
      if (base.kind === 'open') {
        const error = await this.deps.openFile(file);
        if (error) throw new Error(error);
        return this.set({ status: 'opened', ...base });
      }
      if (this.deps.syncing()) {
        this.set({ status: 'installing', ...base, waiting: true });
        while (this.deps.syncing()) {
          await new Promise((r) => setTimeout(r, SYNC_POLL_MS));
          if (this.getState().status !== 'installing') return this.state; // cancelled
        }
      }
      this.set({ status: 'installing', ...base });
      if (base.kind === 'installer') {
        // The same switches electron-updater uses: silent, and start the app when done.
        this.deps.runInstaller(file, ['/S', '--updated', '--force-run']);
        this.deps.quit();
      } else {
        this.deps.relaunch(this.deps.appImagePath!);
      }
    } catch (e) {
      this.set({ status: 'error', ...base, error: e instanceof Error ? e.message : String(e) });
    }
    return this.state;
  }

  /** "Cancel restart" while waiting for a sync. */
  cancelRestart(): void {
    if (this.state.status === 'installing' && this.state.waiting) {
      const { status: _s, waiting: _w, ...base } = this.state;
      this.set({ status: 'ready', ...base });
    }
  }

  /** On quit with an update ready: Windows installs it silently (the AppImage is already in place). */
  installOnQuit(): void {
    if (this.state.status === 'ready' && this.state.kind === 'installer' && this.file) {
      this.deps.runInstaller(this.file, ['/S', '--updated']);
    }
  }

  private async fetchAsset(asset: ReleaseAsset, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<string> {
    const res = await this.deps.fetch(asset.browser_download_url, { headers: { 'user-agent': 'Finanzas' }, signal });
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
    if (res.url && !isTrustedDownload(res.url)) throw new Error('Untrusted download URL');
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastReported = 0;
    for (;;) {
      if (signal.aborted) throw new Error('Cancelled');
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      const fraction = asset.size ? Math.min(received / asset.size, 1) : 0;
      if (fraction - lastReported >= 0.02) {
        lastReported = fraction;
        onProgress(fraction);
      }
    }
    const data = Buffer.concat(chunks);
    if (asset.size && data.length !== asset.size) throw new Error('The download is incomplete');
    const digest = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1];
    if (digest && createHash('sha256').update(data).digest('hex') !== digest.toLowerCase()) {
      throw new Error("The download doesn't match the release");
    }
    if (this.dir) await rm(this.dir, { recursive: true, force: true });
    // The temp folder is shared on Linux, so a fixed name could belong to another user, who could
    // swap the checked file. mkdtemp always makes a new folder that only this user can open.
    this.dir = await mkdtemp(join(this.deps.tempDir, 'finanzas-update-'));
    const file = join(this.dir, asset.name);
    await writeFile(file, data, { flag: 'wx' });
    return file;
  }

  private busy(): boolean {
    return this.state.status === 'checking' || this.state.status === 'downloading' || this.state.status === 'installing';
  }

  private set(state: UpdateState): UpdateState {
    this.state = state;
    this.deps.onState(state);
    return state;
  }

  private nowIso(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }
}
