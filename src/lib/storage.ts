import type {
  AppSettings,
  HistoryDailyRow,
  PackageRecord,
  SnapshotBundle,
  StorageBackendInfo,
  StorageBreakdown,
  StorageDriverKind,
} from './types';
import { sanitizePackageRecord } from './utils.ts';

export const DB_NAME = 'pkgpulse-db';
export const DB_VERSION = 2;
export const STORE_PACKAGES = 'packages';
export const STORE_SETTINGS = 'settings';
export const STORE_HISTORY_DAILY = 'history_daily';
export const STORE_HISTORY_MONTHLY = 'history_monthly';
export const STORE_HISTORY_META = 'history_meta';

const LS_PACKAGES_KEY = 'pkgpulse:packages:v1';
const LS_SETTINGS_KEY = 'pkgpulse:settings:v1';

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  accentColor: 'blue',
  gitlabNamespace: 'your-username',
  gitlabRepo: 'omniver-analytics',
  autoSyncOnline: false,
  alertThresholdPct: 30,
  staleDaysThreshold: 180,
  sidebarCollapsed: false,
};

const FALLBACK_BACKEND: StorageBackendInfo = {
  mode: 'indexeddb',
  driver: 'indexeddb',
  label: 'Browser IndexedDB',
  persistent: true,
  writeProtected: false,
};

interface ServerHealthPayload {
  available?: boolean;
  driver?: string;
  label?: string;
  persistent?: boolean;
  seeded?: boolean;
  writeProtected?: boolean;
}

interface ServerBootstrapPayload {
  health?: ServerHealthPayload;
  packages?: PackageRecord[];
  settings?: AppSettings | null;
  breakdown?: StorageBreakdown | null;
  totalCount?: number;
  paginated?: boolean;
}

export interface ServerSyncStatusInfo {
  running: boolean;
  jobId: string | null;
  total: number;
  completed: number;
  failed: number;
  currentPackage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  cancelled: boolean;
  lastError: string | null;
}

let activeBackend: StorageBackendInfo = { ...FALLBACK_BACKEND };
let serverPaginationMeta: { paginated: boolean; totalCount: number } = {
  paginated: false,
  totalCount: 0,
};
let serverProbePromise: Promise<StorageBackendInfo> | null = null;
const WRITE_TOKEN_STORAGE_KEY = 'pkgpulse_write_token';
let serverWriteToken: string | null =
  typeof window !== 'undefined' ? window.sessionStorage?.getItem(WRITE_TOKEN_STORAGE_KEY) || null : null;

/**
 * Stores or clears the `PKGPULSE_WRITE_TOKEN` bearer secret in `localStorage` for server writes.
 *
 * @param token - Write token string, or `null` to clear.
 */
export function setServerWriteToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  serverWriteToken = clean;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    if (clean) window.sessionStorage.setItem(WRITE_TOKEN_STORAGE_KEY, clean);
    else window.sessionStorage.removeItem(WRITE_TOKEN_STORAGE_KEY);
  }
}

/**
 * Retrieves the currently stored server write token from `localStorage`.
 *
 * @returns Write token string, or `''` if unset.
 */
export function getServerWriteToken(): string {
  return serverWriteToken ?? '';
}

/**
 * Returns metadata about the currently active storage backend (`indexeddb` vs `server`).
 *
 * @returns Active {@link StorageBackendInfo}.
 */
export function getActiveStorageBackend(): StorageBackendInfo {
  return activeBackend;
}

/**
 * Returns pagination state for server-backed package lists.
 *
 * @returns Object with `paginated` flag and `totalCount`.
 */
export function getServerPaginationMeta(): { paginated: boolean; totalCount: number } {
  return { ...serverPaginationMeta };
}

function buildApiHeaders(includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (serverWriteToken) headers.Authorization = `Bearer ${serverWriteToken}`;
  return headers;
}

function normalizeDriver(raw?: string): StorageDriverKind {
  if (raw === 'sqlite' || raw === 'turso' || raw === 'postgres') return raw;
  return 'indexeddb';
}

function toBackendInfo(health?: ServerHealthPayload | null): StorageBackendInfo {
  if (health?.available) {
    return {
      mode: 'server',
      driver: normalizeDriver(health.driver),
      label: health.label || 'Server Database',
      persistent: Boolean(health.persistent ?? true),
      writeProtected: Boolean(health.writeProtected),
    };
  }
  return { ...FALLBACK_BACKEND };
}

/**
 * Probes `/api/storage/health` to determine if a server-side database backend is available.
 *
 * @param force - Bypass cached probe result when `true`.
 * @returns Resolved {@link StorageBackendInfo}.
 */
export async function probeServerStorage(force = false): Promise<StorageBackendInfo> {
  if (typeof window === 'undefined') {
    activeBackend = { ...FALLBACK_BACKEND };
    return activeBackend;
  }
  if (navigator.onLine === false) {
    activeBackend = { ...FALLBACK_BACKEND };
    return activeBackend;
  }
  if (!force && serverProbePromise) return serverProbePromise;

  serverProbePromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch('/api/storage/health', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as ServerHealthPayload;
        activeBackend = toBackendInfo(data);
        return activeBackend;
      }
    } catch {
      // Static hosting (GitHub/GitLab Pages) or offline
    } finally {
      clearTimeout(timer);
    }
    activeBackend = { ...FALLBACK_BACKEND };
    return activeBackend;
  })();

  return serverProbePromise;
}

/**
 * Convenience helper returning `true` when the active storage backend is a server database.
 */
export async function isServerStorageAvailable(): Promise<boolean> {
  const info = await probeServerStorage();
  return info.mode === 'server';
}

/**
 * Opens (and upgrades if needed) the browser IndexedDB `pkgpulse-db` database.
 *
 * @returns Open {@link IDBDatabase} instance.
 */
export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACKAGES)) {
        db.createObjectStore(STORE_PACKAGES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY_DAILY)) {
        const dailyStore = db.createObjectStore(STORE_HISTORY_DAILY, { keyPath: 'key' });
        dailyStore.createIndex('by_package', 'packageId', { unique: false });
        dailyStore.createIndex('by_pkg_date', ['packageId', 'date'], { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY_MONTHLY)) {
        const monthlyStore = db.createObjectStore(STORE_HISTORY_MONTHLY, { keyPath: 'key' });
        monthlyStore.createIndex('by_package', 'packageId', { unique: false });
        monthlyStore.createIndex('by_pkg_month', ['packageId', 'month'], { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY_META)) {
        db.createObjectStore(STORE_HISTORY_META, { keyPath: 'packageId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function deleteIndexMatches(index: IDBIndex, packageId: string): void {
  const range = IDBKeyRange.only(packageId);
  const cursorReq = index.openCursor(range);
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };
}

async function purgePackagesArchiveLocal(packageIds: string[]): Promise<void> {
  if (packageIds.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_HISTORY_DAILY, STORE_HISTORY_MONTHLY, STORE_HISTORY_META],
        'readwrite'
      );
      const dailyIdx = tx.objectStore(STORE_HISTORY_DAILY).index('by_package');
      const monthlyIdx = tx.objectStore(STORE_HISTORY_MONTHLY).index('by_package');
      const metaStore = tx.objectStore(STORE_HISTORY_META);

      for (const id of packageIds) {
        deleteIndexMatches(dailyIdx, id);
        deleteIndexMatches(monthlyIdx, id);
        metaStore.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore when IDB is unavailable
  }
}

/**
 * Removes cold daily, monthly, and metadata archive entries for the specified package IDs.
 *
 * @param packageIds - Package IDs to purge.
 */
export async function purgePackagesArchive(packageIds: string[]): Promise<void> {
  await purgePackagesArchiveLocal(packageIds);
  if (packageIds.length > 0 && (await isServerStorageAvailable())) {
    try {
      await fetch('/api/storage/archive/purge', {
        method: 'POST',
        headers: buildApiHeaders(true),
        body: JSON.stringify({ packageIds }),
      });
    } catch {
      // Keep local mirror updated
    }
  }
}

async function clearAllArchiveStoresLocal(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_HISTORY_DAILY, STORE_HISTORY_MONTHLY, STORE_HISTORY_META],
        'readwrite'
      );
      tx.objectStore(STORE_HISTORY_DAILY).clear();
      tx.objectStore(STORE_HISTORY_MONTHLY).clear();
      tx.objectStore(STORE_HISTORY_META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore when IDB is unavailable
  }
}

/**
 * Clears all cold daily, monthly, and metadata archive stores in the active backend.
 */
export async function clearAllArchiveStores(): Promise<void> {
  await clearAllArchiveStoresLocal();
  if (await isServerStorageAvailable()) {
    try {
      await fetch('/api/storage/archive', {
        method: 'DELETE',
        headers: buildApiHeaders(false),
      });
    } catch {
      // Ignore network error
    }
  }
}

async function loadLocalPackagesOnly(): Promise<PackageRecord[]> {
  try {
    const db = await openDb();
    const items = await new Promise<PackageRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PACKAGES, 'readonly');
      const store = tx.objectStore(STORE_PACKAGES);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as PackageRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    if (items.length > 0) {
      return items.map(sanitizePackageRecord);
    }
  } catch {
    // fallback to localStorage
  }

  try {
    const raw = localStorage.getItem(LS_PACKAGES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PackageRecord[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(sanitizePackageRecord);
    }
  } catch {
    // ignore
  }

  return [];
}

async function loadLocalColdDailyAll(): Promise<HistoryDailyRow[]> {
  try {
    const db = await openDb();
    return await new Promise<HistoryDailyRow[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY_DAILY, 'readonly');
      const req = tx.objectStore(STORE_HISTORY_DAILY).getAll();
      req.onsuccess = () => resolve((req.result as HistoryDailyRow[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function savePackagesLocalMirror(packages: PackageRecord[], replace = true): Promise<void> {
  try {
    const stored = replace ? [] : JSON.parse(localStorage.getItem(LS_PACKAGES_KEY) ?? '[]') as PackageRecord[];
    const byId = new Map(stored.map((pkg) => [pkg.id, pkg]));
    for (const pkg of packages) byId.set(pkg.id, pkg);
    localStorage.setItem(LS_PACKAGES_KEY, JSON.stringify([...byId.values()]));
  } catch {
    // quota fallback
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PACKAGES, 'readwrite');
      const store = tx.objectStore(STORE_PACKAGES);
      if (replace) store.clear();
      for (const pkg of packages) {
        store.put(JSON.parse(JSON.stringify(pkg)));
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage already saved
  }
}

async function fetchStaticSeedSnapshot(): Promise<PackageRecord[]> {
  try {
    const base = import.meta.env.BASE_URL || '/';
    const res = await fetch(`${base}snapshot.json`);
    if (res.ok) {
      const bundle = (await res.json()) as SnapshotBundle;
      if (Array.isArray(bundle.packages)) {
        return bundle.packages.map(sanitizePackageRecord);
      }
    }
  } catch {
    // ignore
  }
  return [];
}

/**
 * Loads tracked packages from the server database or IndexedDB, seeding from `snapshot.json` on first run.
 *
 * @returns Array of sanitized {@link PackageRecord} items.
 */
export async function loadPackagesFromStorage(): Promise<PackageRecord[]> {
  if (typeof window !== 'undefined' && navigator.onLine !== false) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('/api/storage/bootstrap', {
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';

      if (res.ok && ct.includes('application/json')) {
        const payload = (await res.json()) as ServerBootstrapPayload;
        activeBackend = toBackendInfo(payload.health);

        if (activeBackend.mode === 'server') {
          const serverPkgs = Array.isArray(payload.packages)
            ? payload.packages.map(sanitizePackageRecord)
            : [];
          serverPaginationMeta = {
            paginated: Boolean(payload.paginated),
            totalCount: Number(payload.totalCount ?? serverPkgs.length),
          };

          if (serverPkgs.length > 0 || payload.health?.seeded) {
            await savePackagesLocalMirror(serverPkgs);
            if (payload.settings) {
              await saveSettingsLocalMirror(payload.settings);
            }
            return serverPkgs;
          }

          // First-time server DB bootstrap: migrate existing browser IndexedDB or seed snapshot.json
          const localExisting = await loadLocalPackagesOnly();
          if (localExisting.length > 0) {
            const [localSettings, localCold] = await Promise.all([
              loadLocalSettingsOnly(),
              loadLocalColdDailyAll(),
            ]);
            try {
              await fetch('/api/storage/migrate', {
                method: 'POST',
                headers: buildApiHeaders(true),
                body: JSON.stringify({
                  packages: localExisting,
                  settings: localSettings,
                  archiveDaily: localCold,
                }),
              });
            } catch {
              // ignore transient migration write error
            }
            return localExisting;
          }

          const seeded = await fetchStaticSeedSnapshot();
          if (seeded.length > 0) {
            await saveAllPackagesToStorage(seeded);
          }
          return seeded;
        }
      }
    } catch {
      // Static build / offline — fall through to IndexedDB
    }
  }

  const local = await loadLocalPackagesOnly();
  if (local.length > 0) return local;

  const seeded = await fetchStaticSeedSnapshot();
  if (seeded.length > 0) {
    await savePackagesLocalMirror(seeded);
  }
  return seeded;
}

/**
 * Replaces the full list of persisted packages in the active storage backend.
 *
 * @param packages - Complete package list to persist.
 */
export async function saveAllPackagesToStorage(packages: PackageRecord[]): Promise<void> {
  await savePackagesLocalMirror(packages);
  if (await isServerStorageAvailable()) {
    try {
      await fetch('/api/storage/packages', {
        method: 'PUT',
        headers: buildApiHeaders(true),
        body: JSON.stringify({ packages }),
      });
    } catch {
      // Offline / transient network issue; local mirror preserved
    }
  }
}

/**
 * Upserts a batch of packages into the active storage backend.
 *
 * @param packages - Packages to insert or update.
 */
export async function upsertPackagesBatchInStorage(
  packages: PackageRecord[],
  options: { requireServerWrite?: boolean } = {}
): Promise<void> {
  if (packages.length === 0) return;
  if (!options.requireServerWrite) await savePackagesLocalMirror(packages, false);
  const serverAvailable = await isServerStorageAvailable();
  if (!serverAvailable && options.requireServerWrite) throw new Error('Server storage is unavailable');

  if (serverAvailable) {
    const chunkSize = 100;
    for (let i = 0; i < packages.length; i += chunkSize) {
      const slice = packages.slice(i, i + chunkSize);
      try {
        const response = await fetch('/api/storage/packages/batch', {
          method: 'POST',
          headers: buildApiHeaders(true),
          body: JSON.stringify({ packages: slice }),
        });
        if (!response.ok && options.requireServerWrite) {
          throw new Error(`Server rejected the package save (HTTP ${response.status})`);
        }
      } catch (error) {
        if (options.requireServerWrite) throw error;
      }
    }
  }
  if (options.requireServerWrite) await savePackagesLocalMirror(packages, false);
}

/**
 * Triggers a background sync job on the server via `POST /api/sync/start`.
 *
 * @param options - Optional package IDs, stale window, concurrency, and delay.
 * @returns Initial {@link ServerSyncStatusInfo}, or `null` if unavailable.
 */
export async function startServerBackgroundSync(options: {
  packageIds?: string[];
  staleHours?: number;
  concurrency?: number;
  delayMs?: number;
} = {}): Promise<ServerSyncStatusInfo | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const res = await fetch('/api/sync/start', {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify(options),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerSyncStatusInfo;
  } catch {
    return null;
  }
}

/**
 * Polls `GET /api/sync/status` for the active server background sync job.
 *
 * @returns Current {@link ServerSyncStatusInfo}, or `null` if unavailable.
 */
export async function getServerBackgroundSyncStatus(): Promise<ServerSyncStatusInfo | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const res = await fetch('/api/sync/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ServerSyncStatusInfo;
  } catch {
    return null;
  }
}

/**
 * Requests cancellation of the active server background sync job via `POST /api/sync/cancel`.
 *
 * @returns Updated {@link ServerSyncStatusInfo}, or `null` if unavailable.
 */
export async function cancelServerBackgroundSync(): Promise<ServerSyncStatusInfo | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const res = await fetch('/api/sync/cancel', {
      method: 'POST',
      headers: buildApiHeaders(false),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerSyncStatusInfo;
  } catch {
    return null;
  }
}

/**
 * Updates the server auto-sync schedule interval via `POST /api/sync/schedule`.
 *
 * @param intervalHours - Sync interval in hours (`0` to disable).
 * @returns `true` if the server accepted the schedule update.
 */
export async function updateServerSyncSchedule(intervalHours: number): Promise<boolean> {
  if (!(await isServerStorageAvailable())) return false;
  try {
    const res = await fetch('/api/sync/schedule', {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify({ intervalHours }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Triggers a test/manual webhook alert dispatch via `POST /api/alerts/test`.
 *
 * @param webhookUrl - Optional webhook URL override.
 * @returns Dispatch summary, or `null` on failure.
 */
export async function testServerWebhookAlerts(
  webhookUrl: string
): Promise<{ evaluated: number; dispatched: number } | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const res = await fetch('/api/alerts/test', {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify({ webhookUrl }),
    });
    if (!res.ok) return null;
    return (await res.json()) as { evaluated: number; dispatched: number };
  } catch {
    return null;
  }
}

/**
 * Fetches full detail (including `dailySeries`) for a single package from `GET /api/packages/:id`.
 *
 * @param id - Package ID.
 * @returns Full {@link PackageRecord}, or `null` if not found.
 */
export async function fetchPackageDetailFromServer(id: string): Promise<PackageRecord | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const res = await fetch(`/api/storage/packages/${encodeURIComponent(id)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { package?: PackageRecord };
    return data.package ? sanitizePackageRecord(data.package) : null;
  } catch {
    return null;
  }
}

/**
 * Queries a paginated, filtered page of packages from `GET /api/packages`.
 *
 * @param params - Search, ecosystem, scope, sort, and pagination parameters.
 * @returns Page items, total count, and pagination offset/limit.
 */
export async function queryServerPackagesPage(params: {
  names?: string[];
  limit?: number;
  offset?: number;
  q?: string;
  ecosystem?: string;
  scope?: string;
  channel?: string;
  sort?: 'name' | 'pinned' | 'last_synced_at' | 'updated_at';
  dir?: 'asc' | 'desc';
  summary?: boolean;
}): Promise<{ items: PackageRecord[]; total: number; limit: number; offset: number } | null> {
  if (!(await isServerStorageAvailable())) return null;
  try {
    const qs = new URLSearchParams();
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.q) qs.set('q', params.q);
    for (const name of params.names ?? []) qs.append('name', name);
    if (params.ecosystem) qs.set('ecosystem', params.ecosystem);
    if (params.scope) qs.set('scope', params.scope);
    if (params.channel) qs.set('channel', params.channel);
    if (params.sort) qs.set('sort', params.sort);
    if (params.dir) qs.set('dir', params.dir);
    if (params.summary) qs.set('summary', '1');

    const res = await fetch(`/api/storage/packages?${qs.toString()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: PackageRecord[];
      total?: number;
      limit?: number;
      offset?: number;
    };
    return {
      items: Array.isArray(data.items) ? data.items.map(sanitizePackageRecord) : [],
      total: Number(data.total ?? 0),
      limit: Number(data.limit ?? params.limit ?? 50),
      offset: Number(data.offset ?? params.offset ?? 0),
    };
  } catch {
    return null;
  }
}

/**
 * Inserts or updates a single {@link PackageRecord} in the active storage backend.
 *
 * @param pkg - Package record to upsert.
 */
export async function upsertPackageInStorage(pkg: PackageRecord): Promise<void> {
  await savePackagesLocalMirror([pkg], false);

  if (await isServerStorageAvailable()) {
    try {
      await fetch(`/api/storage/packages/${encodeURIComponent(pkg.id)}`, {
        method: 'PUT',
        headers: buildApiHeaders(true),
        body: JSON.stringify(pkg),
      });
    } catch {
      // Keep local mirror
    }
  }
}

/**
 * Deletes a package and its archive history by ID from the active storage backend.
 *
 * @param id - Package ID to remove.
 */
export async function deletePackageFromStorage(id: string): Promise<void> {
  const localAll = await loadLocalPackagesOnly();
  const filtered = localAll.filter((p) => p.id !== id);
  await savePackagesLocalMirror(filtered);
  await purgePackagesArchiveLocal([id]);

  if (await isServerStorageAvailable()) {
    try {
      await fetch(`/api/storage/packages/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: buildApiHeaders(false),
      });
    } catch {
      // Keep local mirror
    }
  }
}

async function loadLocalSettingsOnly(): Promise<AppSettings> {
  try {
    const db = await openDb();
    const record = await new Promise<{ key: string; value: AppSettings } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_SETTINGS, 'readonly');
        const store = tx.objectStore(STORE_SETTINGS);
        const req = store.get('app');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }
    );
    if (record?.value) {
      return { ...DEFAULT_SETTINGS, ...record.value };
    }
  } catch {
    // fallback
  }

  try {
    const raw = localStorage.getItem(LS_SETTINGS_KEY);
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SETTINGS };
}

async function saveSettingsLocalMirror(settings: AppSettings): Promise<void> {
  try {
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      const store = tx.objectStore(STORE_SETTINGS);
      store.put({ key: 'app', value: { ...settings } });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

/**
 * Loads {@link AppSettings} from the server database or IndexedDB, falling back to defaults.
 *
 * @returns Resolved {@link AppSettings}.
 */
export async function loadSettings(): Promise<AppSettings> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/settings', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as { settings?: Partial<AppSettings> };
        if (data.settings) {
          const merged = { ...DEFAULT_SETTINGS, ...data.settings };
          await saveSettingsLocalMirror(merged);
          return merged;
        }
      }
    } catch {
      // fallback local
    }
  }
  return loadLocalSettingsOnly();
}

/**
 * Persists {@link AppSettings} to the server database or IndexedDB.
 *
 * @param settings - Updated application settings.
 */
export async function saveSettings(settings: AppSettings): Promise<void> {
  await saveSettingsLocalMirror(settings);
  if (await isServerStorageAvailable()) {
    try {
      await fetch('/api/storage/settings', {
        method: 'PUT',
        headers: buildApiHeaders(true),
        body: JSON.stringify(settings),
      });
    } catch {
      // Keep local mirror
    }
  }
}

/**
 * Computes a {@link StorageBreakdown} estimate across hot packages, cold daily, and monthly archive stores.
 *
 * @returns Detailed {@link StorageBreakdown}.
 */
export async function estimateStorageBreakdown(): Promise<StorageBreakdown> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/breakdown', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        return (await res.json()) as StorageBreakdown;
      }
    } catch {
      // fallback local
    }
  }

  const packages = await loadLocalPackagesOnly();
  const hotBytes = new Blob([JSON.stringify(packages)]).size;
  const hotKb = Math.max(1, Math.round(hotBytes / 1024));

  let coldBytes = 0;
  let archivedDailyRows = 0;
  let archivedMonthlyRows = 0;

  try {
    const db = await openDb();
    const result = await new Promise<{
      dailyCount: number;
      monthlyCount: number;
      coldBytes: number;
    }>((resolve, reject) => {
      const tx = db.transaction([STORE_HISTORY_DAILY, STORE_HISTORY_MONTHLY], 'readonly');
      const dailyStore = tx.objectStore(STORE_HISTORY_DAILY);
      const monthlyStore = tx.objectStore(STORE_HISTORY_MONTHLY);
      const dailyCountReq = dailyStore.count();
      const monthlyCountReq = monthlyStore.count();

      let dailyCount = 0;
      let monthlyCount = 0;
      let sampledDailyBytes = 0;
      let sampledMonthlyBytes = 0;

      dailyCountReq.onsuccess = () => {
        dailyCount = dailyCountReq.result || 0;
        if (dailyCount > 0) {
          const sampleReq = dailyStore.openCursor();
          let n = 0;
          let sum = 0;
          sampleReq.onsuccess = () => {
            const c = sampleReq.result;
            if (c && n < 25) {
              sum += JSON.stringify(c.value).length;
              n += 1;
              c.continue();
            } else if (n > 0) {
              sampledDailyBytes = Math.round((sum / n) * dailyCount);
            }
          };
        }
      };

      monthlyCountReq.onsuccess = () => {
        monthlyCount = monthlyCountReq.result || 0;
        if (monthlyCount > 0) {
          const sampleReq = monthlyStore.openCursor();
          let n = 0;
          let sum = 0;
          sampleReq.onsuccess = () => {
            const c = sampleReq.result;
            if (c && n < 25) {
              sum += JSON.stringify(c.value).length;
              n += 1;
              c.continue();
            } else if (n > 0) {
              sampledMonthlyBytes = Math.round((sum / n) * monthlyCount);
            }
          };
        }
      };

      tx.oncomplete = () =>
        resolve({
          dailyCount,
          monthlyCount,
          coldBytes: sampledDailyBytes + sampledMonthlyBytes,
        });
      tx.onerror = () => reject(tx.error);
    });

    archivedDailyRows = result.dailyCount;
    archivedMonthlyRows = result.monthlyCount;
    coldBytes = result.coldBytes;
  } catch {
    // Ignore when IDB is unavailable
  }

  const coldKb = coldBytes > 0 ? Math.max(1, Math.round(coldBytes / 1024)) : 0;
  return {
    usedKb: hotKb + coldKb,
    hotKb,
    coldKb,
    packageCount: packages.length,
    archivedDailyRows,
    archivedMonthlyRows,
  };
}

/**
 * Returns total estimated storage usage in KB and total tracked package count.
 *
 * @returns `{ usedKb, packageCount }`.
 */
export async function estimateStorageBytes(): Promise<{ usedKb: number; packageCount: number }> {
  const b = await estimateStorageBreakdown();
  return { usedKb: b.usedKb, packageCount: b.packageCount };
}
