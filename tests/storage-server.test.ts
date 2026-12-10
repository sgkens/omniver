import { afterEach, describe, expect, it } from 'bun:test';
import {
  cancelServerBackgroundSync,
  deletePackageFromStorage,
  estimateStorageBreakdown,
  estimateStorageBytes,
  fetchPackageDetailFromServer,
  getActiveStorageBackend,
  getServerBackgroundSyncStatus,
  getServerPaginationMeta,
  getServerWriteToken,
  isServerStorageAvailable,
  loadPackagesFromStorage,
  loadSettings,
  probeServerStorage,
  queryServerPackagesPage,
  saveAllPackagesToStorage,
  saveSettings,
  setServerWriteToken,
  startServerBackgroundSync,
  testServerWebhookAlerts,
  updateServerSyncSchedule,
  upsertPackageInStorage,
  upsertPackagesBatchInStorage,
} from '../src/lib/storage.ts';
import type { PackageRecord } from '../src/lib/types.ts';

const originalFetch = globalThis.fetch;

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeSamplePkg(id = 'pkg-1'): PackageRecord {
  return {
    id,
    name: 'svelte',
    ecosystem: 'javascript',
    scope: 'frontend',
    description: 'UI framework',
    channels: { npm: 'svelte' },
    latestVersion: '5.60.2',
    dailySeries: [{ date: '2026-12-01', npm: 1000, jsr: 0, jsdelivr: 100, umd: 0 }],
    releases: [],
    lastSyncedAt: '2026-12-01T00:00:00.000Z',
    syncSource: 'live',
  };
}

describe('src/lib/storage in server-backed mode', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevLs = (globalThis as Record<string, unknown>).localStorage;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prevLs;
  });

  it('probes server storage and exercises CRUD, pagination, settings, sync, and breakdown', async () => {
    const store = new Map<string, string>();
    (globalThis as Record<string, unknown>).window = globalThis;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };

    const calls: Array<{ url: string; method: string; auth?: string | null }> = [];
    const samplePkg = makeSamplePkg('pkg-1');

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      const auth =
        init?.headers && typeof init.headers === 'object' && 'Authorization' in init.headers
          ? String((init.headers as Record<string, string>).Authorization)
          : null;
      calls.push({ url, method, auth });

      if (url.includes('/api/storage/bootstrap')) {
        return mockJsonResponse({
          health: {
            available: true,
            driver: 'sqlite',
            label: 'SQLite',
            persistent: true,
            writeProtected: false,
            seeded: true,
            packagesCount: 1,
          },
          packages: [samplePkg],
          paginated: false,
          totalCount: 1,
          settings: {
            theme: 'dark',
            gitlabNamespace: '',
            gitlabRepo: '',
            autoSyncOnline: true,
          },
        });
      }
      if (url.includes('/api/storage/health')) {
        return mockJsonResponse({
          available: true,
          driver: 'sqlite',
          label: 'SQLite',
          persistent: true,
          writeProtected: false,
          packagesCount: 1,
        });
      }
      if (url.includes('/api/storage/packages?')) {
        return mockJsonResponse({
          items: [samplePkg],
          total: 1,
          limit: 20,
          offset: 0,
        });
      }
      if (url.includes('/api/storage/packages/pkg-1') && method === 'GET') {
        return mockJsonResponse({ package: samplePkg });
      }
      if (url.includes('/api/storage/packages') && method === 'GET') {
        return mockJsonResponse({ packages: [samplePkg] });
      }
      if (url.includes('/api/storage/settings') && method === 'GET') {
        return mockJsonResponse({
          settings: {
            theme: 'dark',
            gitlabNamespace: '',
            gitlabRepo: '',
            autoSyncOnline: true,
          },
        });
      }
      if (url.includes('/api/storage/breakdown')) {
        return mockJsonResponse({
          usedKb: 42,
          hotKb: 30,
          coldKb: 12,
          packageCount: 1,
          archivedDailyRows: 10,
          archivedMonthlyRows: 2,
        });
      }
      if (url.includes('/api/sync/status') || url.includes('/api/sync/start') || url.includes('/api/sync/cancel')) {
        return mockJsonResponse({
          running: false,
          jobId: 'sync_1',
          total: 1,
          completed: 1,
          failed: 0,
          currentPackage: null,
          startedAt: '2026-12-01T00:00:00Z',
          finishedAt: '2026-12-01T00:00:05Z',
          cancelled: false,
          lastError: null,
        });
      }
      if (url.includes('/api/alerts/test')) {
        return mockJsonResponse({ evaluated: 2, dispatched: 1, webhookConfigured: true });
      }
      return mockJsonResponse({ ok: true });
    }) as typeof fetch;

    setServerWriteToken('secret-token');
    expect(getServerWriteToken()).toBe('secret-token');

    const backend = await probeServerStorage(true);
    expect(backend.mode).toBe('server');
    expect(backend.driver).toBe('sqlite');
    expect(await isServerStorageAvailable()).toBe(true);
    expect(getActiveStorageBackend().driver).toBe('sqlite');

    const loaded = await loadPackagesFromStorage();
    expect(loaded.length).toBe(1);
    expect(getServerPaginationMeta().totalCount).toBe(1);

    const page = await queryServerPackagesPage({ search: 'svelte', limit: 20, offset: 0 });
    expect(page?.total).toBe(1);

    const detail = await fetchPackageDetailFromServer('pkg-1');
    expect(detail?.id).toBe('pkg-1');

    await saveAllPackagesToStorage([samplePkg]);
    await upsertPackagesBatchInStorage([samplePkg]);
    await upsertPackageInStorage(samplePkg);
    await deletePackageFromStorage('pkg-1');

    const settings = await loadSettings();
    expect(settings.theme).toBe('dark');
    await saveSettings(settings);

    const breakdown = await estimateStorageBreakdown();
    expect(breakdown.usedKb).toBe(42);
    const bytes = await estimateStorageBytes();
    expect(bytes.packageCount).toBe(1);

    const syncStart = await startServerBackgroundSync({ packageIds: ['pkg-1'] });
    expect(syncStart?.jobId).toBe('sync_1');
    expect((await getServerBackgroundSyncStatus())?.completed).toBe(1);
    expect((await cancelServerBackgroundSync())?.jobId).toBe('sync_1');
    expect(await updateServerSyncSchedule(12)).toBe(true);
    expect((await testServerWebhookAlerts('https://hooks.example.test'))?.dispatched).toBe(1);

    // Confirm write token header was sent on mutations
    expect(calls.some((c) => c.method === 'PUT' && c.auth === 'Bearer secret-token')).toBe(true);
    setServerWriteToken(null);
    expect(getServerWriteToken()).toBe('');
  });
});
