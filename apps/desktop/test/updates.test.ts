import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../src/shared/ipc.ts';
import { compareVersions, isTrustedDownload, pickAsset, UpdateManager, type Release, type ReleaseAsset, type UpdateDeps } from '../src/main/updates.ts';

const asset = (name: string, data = 'x'): ReleaseAsset & { data: string } => ({
  name,
  size: Buffer.byteLength(data),
  browser_download_url: `https://github.com/o/finanzas/releases/download/v0.3.0/${name}`,
  digest: `sha256:${createHash('sha256').update(data).digest('hex')}`,
  data,
});
const ASSETS = [
  asset('Finanzas-Setup-0.3.0.exe', 'windows installer'),
  asset('Finanzas-0.3.0-mac-arm64.dmg'),
  asset('Finanzas-0.3.0-mac-x64.dmg'),
  asset('Finanzas-0.3.0-mac-arm64.zip'),
  asset('Finanzas-0.3.0-linux-x86_64.AppImage', 'new appimage'),
  asset('Finanzas-0.3.0-linux-amd64.deb'),
];
const release = (over: Partial<Release> = {}): Release => ({ tag_name: 'v0.3.0', html_url: 'https://github.com/o/finanzas/releases/tag/v0.3.0', draft: false, prerelease: false, assets: ASSETS, ...over });

function fakeFetch(rel: Release | null, overrideData?: string) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.startsWith('https://api.github.com/')) return rel ? new Response(JSON.stringify(rel)) : new Response('{}', { status: 404 });
    const a = ASSETS.find((x) => x.browser_download_url === u);
    return a ? new Response(overrideData ?? a.data) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
}

function manager(over: Partial<UpdateDeps> = {}) {
  const states: UpdateState[] = [];
  let skipped: string | null = null;
  const deps: UpdateDeps = {
    repo: 'o/finanzas',
    currentVersion: '0.2.0',
    platform: 'win32',
    arch: 'x64',
    tempDir: mkdtempSync(join(tmpdir(), 'fin-upd-')),
    fetch: fakeFetch(release()),
    enabled: () => true,
    skipped: () => skipped,
    setSkipped: (v) => (skipped = v),
    onState: (s) => states.push(s),
    runInstaller: vi.fn(),
    relaunch: vi.fn(),
    quit: vi.fn(),
    syncing: () => false,
    openFile: vi.fn(async () => ''),
    ...over,
  };
  return { m: new UpdateManager(deps), deps, states };
}

describe('download folder', () => {
  it('is new and private each time, and the previous one goes', async () => {
    const { m, deps } = manager({ platform: 'darwin', arch: 'arm64' });
    await m.check();
    await m.download();
    const [first] = readdirSync(deps.tempDir);
    expect(first).toMatch(/^finanzas-update-.{6}$/);
    if (process.platform !== 'win32') expect(statSync(join(deps.tempDir, first!)).mode & 0o777).toBe(0o700);
    await m.check();
    await m.download();
    const after = readdirSync(deps.tempDir);
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(first);
  });
});

describe('compareVersions', () => {
  it('orders releases and pre-releases', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.0', '1.2.0-dev.7')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0-dev.10', '1.2.0-dev.9')).toBeGreaterThan(0);
    expect(compareVersions('nonsense', '1.0.0')).toBe(0);
  });
});

describe('pickAsset', () => {
  it('finds the file for each system and how it installs', () => {
    expect(pickAsset(ASSETS, { platform: 'win32', arch: 'x64', appImage: false })).toMatchObject({ asset: { name: 'Finanzas-Setup-0.3.0.exe' }, kind: 'installer' });
    expect(pickAsset(ASSETS, { platform: 'darwin', arch: 'arm64', appImage: false })).toMatchObject({ asset: { name: 'Finanzas-0.3.0-mac-arm64.dmg' }, kind: 'open' });
    expect(pickAsset(ASSETS, { platform: 'darwin', arch: 'x64', appImage: false })?.asset.name).toBe('Finanzas-0.3.0-mac-x64.dmg');
    expect(pickAsset(ASSETS, { platform: 'linux', arch: 'x64', appImage: true })).toMatchObject({ asset: { name: 'Finanzas-0.3.0-linux-x86_64.AppImage' }, kind: 'appimage' });
    expect(pickAsset(ASSETS, { platform: 'linux', arch: 'x64', appImage: false })).toMatchObject({ asset: { name: 'Finanzas-0.3.0-linux-amd64.deb' }, kind: 'open' });
    expect(pickAsset(ASSETS, { platform: 'linux', arch: 'arm64', appImage: true })).toBeNull();
  });

  it('ignores the version-less copies made for the website', () => {
    const both = [asset('Finanzas-Setup.exe'), asset('Finanzas-mac-arm64.dmg'), asset('Finanzas-linux-amd64.deb'), ...ASSETS];
    expect(pickAsset(both, { platform: 'win32', arch: 'x64', appImage: false })?.asset.name).toBe('Finanzas-Setup-0.3.0.exe');
    expect(pickAsset(both, { platform: 'darwin', arch: 'arm64', appImage: false })?.asset.name).toBe('Finanzas-0.3.0-mac-arm64.dmg');
    expect(pickAsset(both, { platform: 'linux', arch: 'x64', appImage: false })?.asset.name).toBe('Finanzas-0.3.0-linux-amd64.deb');
  });
});

it('only trusts GitHub download hosts over https', () => {
  expect(isTrustedDownload('https://github.com/o/r/releases/download/v1/x.exe')).toBe(true);
  expect(isTrustedDownload('https://objects.githubusercontent.com/abc')).toBe(true);
  expect(isTrustedDownload('http://github.com/x')).toBe(false);
  expect(isTrustedDownload('https://github.com.evil.example/x')).toBe(false);
  expect(isTrustedDownload('not a url')).toBe(false);
});

describe('UpdateManager', () => {
  it('reports a newer release, and nothing when up to date, a draft, or not for this system', async () => {
    expect(await manager().m.check()).toMatchObject({ status: 'available', version: '0.3.0', kind: 'installer', skipped: false });
    expect((await manager({ currentVersion: '0.3.0' }).m.check()).status).toBe('none');
    expect((await manager({ fetch: fakeFetch(release({ prerelease: true })) }).m.check()).status).toBe('none');
    expect((await manager({ platform: 'linux', arch: 'arm64', appImagePath: '/x.AppImage' }).m.check()).status).toBe('none');
    expect((await manager({ fetch: fakeFetch(null) }).m.check()).status).toBe('none');
  });

  it('is off without a repository', async () => {
    const { m, deps } = manager({ repo: '' });
    expect(m.available).toBe(false);
    expect((await m.check()).status).toBe('idle');
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('remembers a skipped version', async () => {
    const { m } = manager();
    await m.check();
    m.skip();
    expect(m.getState().skipped).toBe(true);
    expect((await m.check()).skipped).toBe(true);
  });

  it('Windows: downloads and verifies, then runs the installer silently on "Restart now"', async () => {
    const { m, deps, states } = manager();
    await m.check();
    expect(await m.download()).toMatchObject({ status: 'ready', totalBytes: Buffer.byteLength('windows installer') });
    expect(states.some((s) => s.status === 'downloading')).toBe(true);
    expect(deps.runInstaller).not.toHaveBeenCalled();
    await m.restart();
    const [path, args] = (deps.runInstaller as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(readFileSync(path, 'utf8')).toBe('windows installer');
    expect(args).toEqual(['/S', '--updated', '--force-run']);
    expect(deps.quit).toHaveBeenCalled();
  });

  it('Windows: installs on quit without starting the app again', async () => {
    const { m, deps } = manager();
    await m.check();
    await m.download();
    m.installOnQuit();
    expect((deps.runInstaller as ReturnType<typeof vi.fn>).mock.calls[0]![1]).toEqual(['/S', '--updated']);
    expect(deps.quit).not.toHaveBeenCalled();
  });

  it('waits for a running sync before restarting, unless cancelled', async () => {
    vi.useFakeTimers();
    try {
      let syncing = true;
      const { m, deps } = manager({ syncing: () => syncing });
      await m.check();
      await m.download();
      const restarting = m.restart();
      expect(m.getState()).toMatchObject({ status: 'installing', waiting: true });
      m.cancelRestart();
      await vi.advanceTimersByTimeAsync(1_000);
      await restarting;
      expect(m.getState().status).toBe('ready');
      expect(deps.runInstaller).not.toHaveBeenCalled();

      const again = m.restart();
      syncing = false;
      await vi.advanceTimersByTimeAsync(1_000);
      await again;
      expect(deps.runInstaller).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancelling a download goes back to "available"', async () => {
    let release_: () => void = () => undefined;
    const slow = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith('https://api.github.com/')) return new Response(JSON.stringify(release()));
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('windows'));
          release_ = () => c.close();
        },
      });
      init?.signal?.addEventListener('abort', () => release_());
      return new Response(body);
    }) as unknown as typeof fetch;
    const { m } = manager({ fetch: slow });
    await m.check();
    const downloading = m.download();
    await new Promise((r) => setTimeout(r, 0));
    m.cancel();
    expect(await downloading).toMatchObject({ status: 'available' });
  });

  it('refuses a download that does not match the release', async () => {
    const { m, deps } = manager({ fetch: fakeFetch(release(), 'tampered!!!!!!!!!') });
    await m.check();
    const s = await m.download();
    expect(s.status).toBe('error');
    await m.restart();
    expect(deps.runInstaller).not.toHaveBeenCalled();
  });

  it('AppImage: replaces the running file once downloaded, and relaunches on "Restart now"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fin-appimage-'));
    const appImagePath = join(dir, 'Finanzas.AppImage');
    writeFileSync(appImagePath, 'old appimage');
    const { m, deps } = manager({ platform: 'linux', appImagePath });
    await m.check();
    expect((await m.download()).status).toBe('ready');
    expect(readFileSync(appImagePath, 'utf8')).toBe('new appimage');
    // Windows has no executable bit.
    if (process.platform !== 'win32') expect(statSync(appImagePath).mode & 0o111).not.toBe(0);
    expect(deps.relaunch).not.toHaveBeenCalled();
    expect((await m.restart()).status).toBe('installing');
    expect(deps.relaunch).toHaveBeenCalledWith(appImagePath);
  });

  it('macOS and .deb: open the file for the user to finish', async () => {
    const { m, deps } = manager({ platform: 'darwin', arch: 'arm64' });
    await m.check();
    expect((await m.download()).status).toBe('ready');
    expect(deps.openFile).not.toHaveBeenCalled();
    expect((await m.restart()).status).toBe('opened');
    expect(deps.openFile).toHaveBeenCalledWith(expect.stringMatching(/Finanzas-0\.3\.0-mac-arm64\.dmg$/));
    expect((await m.restart()).status).toBe('opened'); // "Open installer" again

    const failing = manager({ platform: 'linux', openFile: async () => 'No application' });
    await failing.m.check();
    await failing.m.download();
    expect(await failing.m.restart()).toMatchObject({ status: 'error', error: 'No application' });
  });

  it('turns a failed check into an error state', async () => {
    const { m } = manager({ fetch: vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch });
    expect(await m.check(true)).toMatchObject({ status: 'error', manual: true, error: 'GitHub: HTTP 500' });
  });
});
