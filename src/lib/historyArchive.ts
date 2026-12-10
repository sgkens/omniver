import {
  STORE_HISTORY_DAILY,
  STORE_HISTORY_META,
  STORE_HISTORY_MONTHLY,
  isServerStorageAvailable,
  openDb,
} from './storage.ts';
import type {
  DailyMetricPoint,
  HistoryArchiveMeta,
  HistoryDailyRow,
  HistoryMonthlyRow,
  PackageRecord,
} from './types';
import {
  HOT_WINDOW_DAYS,
  mergeDailySeriesFull,
  splitHotAndColdSeries,
} from './utils.ts';

function toDailyPoint(row: DailyMetricPoint): DailyMetricPoint {
  return {
    date: row.date,
    npm: row.npm || 0,
    jsr: row.jsr || 0,
    jsdelivr: row.jsdelivr || 0,
    umd: row.umd || 0,
    rubygems: row.rubygems || 0,
    pypi: row.pypi || 0,
    cargo: row.cargo || 0,
    composer: row.composer || 0,
    nuget: row.nuget || 0,
    choco: row.choco || 0,
    psgallery: row.psgallery || 0,
  };
}

function sameChannelValues(a: DailyMetricPoint, b: DailyMetricPoint): boolean {
  return (
    (a.npm || 0) === (b.npm || 0) &&
    (a.jsr || 0) === (b.jsr || 0) &&
    (a.jsdelivr || 0) === (b.jsdelivr || 0) &&
    (a.umd || 0) === (b.umd || 0) &&
    (a.rubygems || 0) === (b.rubygems || 0) &&
    (a.pypi || 0) === (b.pypi || 0) &&
    (a.cargo || 0) === (b.cargo || 0) &&
    (a.composer || 0) === (b.composer || 0) &&
    (a.nuget || 0) === (b.nuget || 0) &&
    (a.choco || 0) === (b.choco || 0) &&
    (a.psgallery || 0) === (b.psgallery || 0)
  );
}

/**
 * Aggregates daily metric points into monthly {@link MonthlyArchiveRecord} rollups for a package.
 *
 * @param packageId - Target package ID.
 * @param daily - Full or cold daily metric points.
 * @returns Sorted monthly archive records.
 */
export function computeMonthlyRollups(
  packageId: string,
  allPoints: DailyMetricPoint[]
): HistoryMonthlyRow[] {
  const byMonth = new Map<string, HistoryMonthlyRow>();
  for (const pt of allPoints) {
    if (!pt.date || pt.date.length < 7) continue;
    const month = pt.date.slice(0, 7);
    const cur = byMonth.get(month) ?? {
      key: `${packageId}::${month}`,
      packageId,
      month,
      date: month,
      daysRecorded: 0,
      npm: 0,
      jsr: 0,
      jsdelivr: 0,
      umd: 0,
      rubygems: 0,
      pypi: 0,
      cargo: 0,
      composer: 0,
      nuget: 0,
      choco: 0,
      psgallery: 0,
    };
    cur.daysRecorded += 1;
    cur.npm += pt.npm || 0;
    cur.jsr += pt.jsr || 0;
    cur.jsdelivr += pt.jsdelivr || 0;
    cur.umd += pt.umd || 0;
    cur.rubygems = (cur.rubygems ?? 0) + (pt.rubygems || 0);
    cur.pypi = (cur.pypi ?? 0) + (pt.pypi || 0);
    cur.cargo = (cur.cargo ?? 0) + (pt.cargo || 0);
    cur.composer = (cur.composer ?? 0) + (pt.composer || 0);
    cur.nuget = (cur.nuget ?? 0) + (pt.nuget || 0);
    cur.choco = (cur.choco ?? 0) + (pt.choco || 0);
    cur.psgallery = (cur.psgallery ?? 0) + (pt.psgallery || 0);
    byMonth.set(month, cur);
  }
  return Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month));
}

function earliestIsoDate(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * Splits a full daily series into hot and cold windows, persists cold daily and monthly rollups
 * into IndexedDB or the server database, and returns the updated hot series and archive metadata.
 *
 * @param pkgId - Target package ID.
 * @param fullSeries - Complete merged daily series.
 * @returns Hot daily series (`<= 365` days) and {@link HistoryArchiveMeta}.
 */
export async function upsertPackageArchive(
  packageId: string,
  incomingPatch: Map<string, Partial<DailyMetricPoint>>,
  hotBaseline: DailyMetricPoint[],
  metaHints?: {
    npmCreatedAt?: string;
    npmBackfilledTo?: string;
  }
): Promise<{
  hotSeries: DailyMetricPoint[];
  meta: HistoryArchiveMeta;
}> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/archive/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId,
          incomingEntries: Array.from(incomingPatch.entries()),
          hotBaseline,
          metaHints,
        }),
      });
      if (res.ok) {
        return (await res.json()) as {
          hotSeries: DailyMetricPoint[];
          meta: HistoryArchiveMeta;
        };
      }
    } catch {
      // Fallback to local IndexedDB when offline
    }
  }

  const nowIso = new Date().toISOString();

  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        [STORE_HISTORY_DAILY, STORE_HISTORY_MONTHLY, STORE_HISTORY_META],
        'readwrite'
      );
      const dailyStore = tx.objectStore(STORE_HISTORY_DAILY);
      const monthlyStore = tx.objectStore(STORE_HISTORY_MONTHLY);
      const metaStore = tx.objectStore(STORE_HISTORY_META);

      const dailyReq = dailyStore.index('by_package').getAll(packageId);
      const monthlyReq = monthlyStore.index('by_package').getAll(packageId);
      const metaReq = metaStore.get(packageId);

      let existingCold: HistoryDailyRow[] = [];
      let existingMonthly: HistoryMonthlyRow[] = [];
      let prevMeta: HistoryArchiveMeta | undefined;
      let loadedCount = 0;

      const tryCommit = () => {
        loadedCount += 1;
        if (loadedCount < 3) return;

        const existingColdByDate = new Map<string, HistoryDailyRow>();
        for (const r of existingCold) {
          existingColdByDate.set(r.date, r);
        }

        const existingMonthlyByMonth = new Map<string, HistoryMonthlyRow>();
        for (const m of existingMonthly) {
          existingMonthlyByMonth.set(m.month, m);
        }

        // Merge: [existingCold, hotBaseline] + incomingPatch (preserves untouched channels)
        const baseMerged = mergeDailySeriesFull(
          [...existingCold.map(toDailyPoint), ...hotBaseline.map(toDailyPoint)],
          new Map()
        );
        const allMerged = mergeDailySeriesFull(baseMerged, incomingPatch);
        const { hotSeries, coldSeries } = splitHotAndColdSeries(allMerged, HOT_WINDOW_DAYS);

        const nextColdDates = new Set<string>();
        for (const pt of coldSeries) {
          nextColdDates.add(pt.date);
          const prevRow = existingColdByDate.get(pt.date);
          if (!prevRow || !sameChannelValues(prevRow, pt)) {
            const row: HistoryDailyRow = {
              key: `${packageId}::${pt.date}`,
              packageId,
              ...toDailyPoint(pt),
            };
            dailyStore.put(row);
          }
        }
        // Remove cold rows that either moved into hotSeries or are no longer cold
        for (const oldRow of existingCold) {
          if (!nextColdDates.has(oldRow.date)) {
            dailyStore.delete(oldRow.key);
          }
        }

        const nextMonthly = computeMonthlyRollups(packageId, allMerged);
        const nextMonths = new Set<string>();
        for (const m of nextMonthly) {
          nextMonths.add(m.month);
          const prevM = existingMonthlyByMonth.get(m.month);
          if (
            !prevM ||
            prevM.daysRecorded !== m.daysRecorded ||
            !sameChannelValues(prevM, m)
          ) {
            monthlyStore.put(m);
          }
        }
        for (const oldM of existingMonthly) {
          if (!nextMonths.has(oldM.month)) {
            monthlyStore.delete(oldM.key);
          }
        }

        const nextMeta: HistoryArchiveMeta = {
          packageId,
          earliestDate: allMerged[0]?.date ?? null,
          latestDate: allMerged[allMerged.length - 1]?.date ?? null,
          coldDays: coldSeries.length,
          totalDays: allMerged.length,
          archivedMonths: nextMonthly.length,
          npmCreatedAt: metaHints?.npmCreatedAt ?? prevMeta?.npmCreatedAt,
          npmBackfilledTo: earliestIsoDate(
            metaHints?.npmBackfilledTo,
            prevMeta?.npmBackfilledTo
          ),
          lastArchivedAt: nowIso,
        };
        metaStore.put(nextMeta);

        tx.oncomplete = () => resolve({ hotSeries, meta: nextMeta });
      };

      dailyReq.onsuccess = () => {
        existingCold = (dailyReq.result as HistoryDailyRow[]) ?? [];
        tryCommit();
      };
      monthlyReq.onsuccess = () => {
        existingMonthly = (monthlyReq.result as HistoryMonthlyRow[]) ?? [];
        tryCommit();
      };
      metaReq.onsuccess = () => {
        prevMeta = metaReq.result as HistoryArchiveMeta | undefined;
        tryCommit();
      };

      tx.onerror = () => reject(tx.error ?? new Error('Failed to write archive'));
    });
  } catch {
    // Fallback when IndexedDB is unavailable (e.g. Node CLI / SSR)
    const allMerged = mergeDailySeriesFull(hotBaseline, incomingPatch);
    const { hotSeries, coldSeries } = splitHotAndColdSeries(allMerged, HOT_WINDOW_DAYS);
    return {
      hotSeries,
      meta: {
        packageId,
        earliestDate: allMerged[0]?.date ?? null,
        latestDate: allMerged[allMerged.length - 1]?.date ?? null,
        coldDays: coldSeries.length,
        totalDays: allMerged.length,
        archivedMonths: computeMonthlyRollups(packageId, allMerged).length,
        npmCreatedAt: metaHints?.npmCreatedAt,
        npmBackfilledTo: metaHints?.npmBackfilledTo,
        lastArchivedAt: nowIso,
      },
    };
  }
}

/**
 * Retrieves {@link HistoryArchiveMeta} for a single package from the active archive store.
 *
 * @param pkgId - Target package ID.
 * @returns Archive metadata, or `null` if none exists.
 */
export async function getPackageArchiveMeta(
  packageId: string
): Promise<HistoryArchiveMeta | null> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch(`/api/storage/archive/meta/${encodeURIComponent(packageId)}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as { meta?: HistoryArchiveMeta | null };
        return data.meta ?? null;
      }
    } catch {
      // fallback local
    }
  }

  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY_META, 'readonly');
      const req = tx.objectStore(STORE_HISTORY_META).get(packageId);
      req.onsuccess = () => resolve((req.result as HistoryArchiveMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Lists {@link HistoryArchiveMeta} for all archived packages, keyed by `packageId`.
 *
 * @returns Map of `packageId` to {@link HistoryArchiveMeta}.
 */
export async function listAllArchiveMeta(): Promise<Record<string, HistoryArchiveMeta>> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/archive/meta', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { meta?: Record<string, HistoryArchiveMeta> };
        if (data.meta) return data.meta;
      }
    } catch {
      // fallback local
    }
  }

  try {
    const db = await openDb();
    const list = await new Promise<HistoryArchiveMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY_META, 'readonly');
      const req = tx.objectStore(STORE_HISTORY_META).getAll();
      req.onsuccess = () => resolve((req.result as HistoryArchiveMeta[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    const out: Record<string, HistoryArchiveMeta> = {};
    for (const m of list) {
      out[m.packageId] = m;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Loads cold daily archive points (older than the 365-day hot window) for a package.
 *
 * @param pkgId - Target package ID.
 * @returns Sorted cold {@link DailyMetricPoint} array.
 */
export async function loadPackageColdDaily(
  packageId: string,
  startDate?: string,
  endDate?: string
): Promise<DailyMetricPoint[]> {
  if (await isServerStorageAvailable()) {
    try {
      const params = new URLSearchParams();
      if (startDate) params.set('start', startDate);
      if (endDate) params.set('end', endDate);
      const qs = params.toString();
      const url = `/api/storage/archive/daily/${encodeURIComponent(packageId)}${qs ? `?${qs}` : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { rows?: DailyMetricPoint[] };
        if (Array.isArray(data.rows)) return data.rows;
      }
    } catch {
      // fallback local
    }
  }

  try {
    const db = await openDb();
    const rows = await new Promise<HistoryDailyRow[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY_DAILY, 'readonly');
      const store = tx.objectStore(STORE_HISTORY_DAILY);
      let req: IDBRequest<HistoryDailyRow[]>;
      if (startDate || endDate) {
        const range = IDBKeyRange.bound(
          [packageId, startDate ?? '0000-00-00'],
          [packageId, endDate ?? '9999-99-99']
        );
        req = store.index('by_pkg_date').getAll(range);
      } else {
        req = store.index('by_package').getAll(packageId);
      }
      req.onsuccess = () => resolve((req.result as HistoryDailyRow[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return rows.map(toDailyPoint).sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

/**
 * Loads pre-aggregated monthly archive records for a package.
 *
 * @param pkgId - Target package ID.
 * @returns Sorted {@link MonthlyArchiveRecord} array.
 */
export async function loadPackageMonthlyArchive(
  packageId: string,
  startMonth?: string
): Promise<HistoryMonthlyRow[]> {
  if (await isServerStorageAvailable()) {
    try {
      const params = new URLSearchParams();
      if (startMonth) params.set('startMonth', startMonth);
      const qs = params.toString();
      const url = `/api/storage/archive/monthly/${encodeURIComponent(packageId)}${qs ? `?${qs}` : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { rows?: HistoryMonthlyRow[] };
        if (Array.isArray(data.rows)) return data.rows;
      }
    } catch {
      // fallback local
    }
  }

  try {
    const db = await openDb();
    const rows = await new Promise<HistoryMonthlyRow[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HISTORY_MONTHLY, 'readonly');
      const store = tx.objectStore(STORE_HISTORY_MONTHLY);
      let req: IDBRequest<HistoryMonthlyRow[]>;
      if (startMonth) {
        const range = IDBKeyRange.bound(
          [packageId, startMonth],
          [packageId, '9999-99']
        );
        req = store.index('by_pkg_month').getAll(range);
      } else {
        req = store.index('by_package').getAll(packageId);
      }
      req.onsuccess = () => resolve((req.result as HistoryMonthlyRow[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return rows.sort((a, b) => a.month.localeCompare(b.month));
  } catch {
    return [];
  }
}

/**
 * Loads and merges cold archive daily points with a package's hot `dailySeries`.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @returns Complete merged daily series.
 */
export async function loadMergedPackageDailySeries(
  pkg: PackageRecord,
  windowDays: number | 'all'
): Promise<DailyMetricPoint[]> {
  if (windowDays !== 'all' && windowDays <= HOT_WINDOW_DAYS) {
    return [...pkg.dailySeries].sort((a, b) => a.date.localeCompare(b.date));
  }
  const startDate =
    windowDays === 'all'
      ? undefined
      : new Date(Date.now() - windowDays * 86400000).toISOString().slice(0, 10);
  const coldRows = await loadPackageColdDaily(pkg.id, startDate);
  if (coldRows.length === 0) {
    return [...pkg.dailySeries].sort((a, b) => a.date.localeCompare(b.date));
  }
  return mergeDailySeriesFull(
    [...coldRows, ...pkg.dailySeries.map(toDailyPoint)],
    new Map()
  );
}

/**
 * Loads monthly rollup points for a package, combining archived monthly records with hot-window data.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @returns Monthly {@link DailyMetricPoint} series.
 */
export async function loadMergedPackageMonthlySource(
  pkg: PackageRecord,
  maxMonths: number | 'all'
): Promise<DailyMetricPoint[]> {
  if (maxMonths !== 'all' && maxMonths <= 12) {
    return [...pkg.dailySeries].sort((a, b) => a.date.localeCompare(b.date));
  }
  const startMonth =
    maxMonths === 'all'
      ? undefined
      : (() => {
          const d = new Date();
          d.setUTCMonth(d.getUTCMonth() - maxMonths);
          return d.toISOString().slice(0, 7);
        })();

  const monthlyRows = await loadPackageMonthlyArchive(pkg.id, startMonth);
  if (monthlyRows.length === 0) {
    return [...pkg.dailySeries].sort((a, b) => a.date.localeCompare(b.date));
  }
  const byMonth = new Map<string, DailyMetricPoint>();
  for (const row of monthlyRows) {
    byMonth.set(row.month, {
      ...toDailyPoint(row),
      date: row.month,
    });
  }
  const hotMonthly = computeMonthlyRollups(pkg.id, pkg.dailySeries);
  for (const hm of hotMonthly) {
    if (!byMonth.has(hm.month)) {
      byMonth.set(hm.month, {
        ...toDailyPoint(hm),
        date: hm.month,
      });
    }
  }
  return Array.from(byMonth.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function sumSeriesByDate(seriesList: DailyMetricPoint[][]): DailyMetricPoint[] {
  const byDate = new Map<string, DailyMetricPoint>();
  for (const series of seriesList) {
    for (const pt of series) {
      if (!pt.date) continue;
      const cur = byDate.get(pt.date) ?? {
        date: pt.date,
        npm: 0,
        jsr: 0,
        jsdelivr: 0,
        umd: 0,
        rubygems: 0,
        pypi: 0,
        cargo: 0,
        composer: 0,
        nuget: 0,
        choco: 0,
        psgallery: 0,
      };
      cur.npm += pt.npm || 0;
      cur.jsr += pt.jsr || 0;
      cur.jsdelivr += pt.jsdelivr || 0;
      cur.umd += pt.umd || 0;
      cur.rubygems = (cur.rubygems ?? 0) + (pt.rubygems || 0);
      cur.pypi = (cur.pypi ?? 0) + (pt.pypi || 0);
      cur.cargo = (cur.cargo ?? 0) + (pt.cargo || 0);
      cur.composer = (cur.composer ?? 0) + (pt.composer || 0);
      cur.nuget = (cur.nuget ?? 0) + (pt.nuget || 0);
      cur.choco = (cur.choco ?? 0) + (pt.choco || 0);
      cur.psgallery = (cur.psgallery ?? 0) + (pt.psgallery || 0);
      byDate.set(pt.date, cur);
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Aggregates merged hot+cold daily series across multiple packages into a single combined series.
 *
 * @param packages - Package records to aggregate.
 * @returns Combined daily series sorted by date.
 */
export async function loadAggregatedDailySeries(
  packages: PackageRecord[],
  windowDays: number | 'all'
): Promise<DailyMetricPoint[]> {
  if (packages.length === 0) return [];
  if (windowDays !== 'all' && windowDays <= HOT_WINDOW_DAYS) {
    return sumSeriesByDate(packages.map((p) => p.dailySeries));
  }
  const perPkg = await Promise.all(
    packages.map((pkg) => loadMergedPackageDailySeries(pkg, windowDays))
  );
  return sumSeriesByDate(perPkg);
}

/**
 * Aggregates monthly series across multiple packages into a combined monthly source.
 *
 * @param packages - Package records to aggregate.
 * @returns Combined monthly {@link DailyMetricPoint} series.
 */
export async function loadAggregatedMonthlySource(
  packages: PackageRecord[],
  maxMonths: number | 'all'
): Promise<DailyMetricPoint[]> {
  if (packages.length === 0) return [];
  if (maxMonths !== 'all' && maxMonths <= 12) {
    return sumSeriesByDate(packages.map((p) => p.dailySeries));
  }
  const perPkg = await Promise.all(
    packages.map((pkg) => loadMergedPackageMonthlySource(pkg, maxMonths))
  );
  return sumSeriesByDate(perPkg);
}

/**
 * Exports all cold daily, monthly rollup, and metadata records from the active archive backend.
 *
 * @returns Full archive export bundle.
 */
export async function exportFullArchiveData(): Promise<{
  archiveDaily: HistoryDailyRow[];
  archiveMeta: HistoryArchiveMeta[];
}> {
  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/archive/export', { cache: 'no-store' });
      if (res.ok) {
        return (await res.json()) as {
          archiveDaily: HistoryDailyRow[];
          archiveMeta: HistoryArchiveMeta[];
        };
      }
    } catch {
      // fallback local
    }
  }

  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_HISTORY_DAILY, STORE_HISTORY_META], 'readonly');
      const dailyReq = tx.objectStore(STORE_HISTORY_DAILY).getAll();
      const metaReq = tx.objectStore(STORE_HISTORY_META).getAll();
      let archiveDaily: HistoryDailyRow[] = [];
      let archiveMeta: HistoryArchiveMeta[] = [];
      let count = 0;
      const done = () => {
        count += 1;
        if (count === 2) resolve({ archiveDaily, archiveMeta });
      };
      dailyReq.onsuccess = () => {
        archiveDaily = (dailyReq.result as HistoryDailyRow[]) ?? [];
        done();
      };
      metaReq.onsuccess = () => {
        archiveMeta = (metaReq.result as HistoryArchiveMeta[]) ?? [];
        done();
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return { archiveDaily: [], archiveMeta: [] };
  }
}

/**
 * Imports cold daily, monthly rollup, and metadata records into the active archive backend.
 *
 * @param archive - Exported archive bundle.
 * @param mode - `'replace'` clears existing archive data first; `'merge'` upserts.
 */
export async function importArchiveData(
  packages: PackageRecord[],
  archiveDaily: HistoryDailyRow[] = []
): Promise<void> {
  if (archiveDaily.length === 0) return;

  if (await isServerStorageAvailable()) {
    try {
      const res = await fetch('/api/storage/archive/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packages, archiveDaily }),
      });
      if (res.ok) return;
    } catch {
      // fallback local
    }
  }

  const byPkg = new Map<string, DailyMetricPoint[]>();
  for (const row of archiveDaily) {
    if (!row.packageId || !row.date) continue;
    const list = byPkg.get(row.packageId) ?? [];
    list.push(toDailyPoint(row));
    byPkg.set(row.packageId, list);
  }
  for (const pkg of packages) {
    const cold = byPkg.get(pkg.id);
    if (!cold || cold.length === 0) continue;
    const patch = new Map<string, Partial<DailyMetricPoint>>();
    for (const pt of cold) {
      patch.set(pt.date, pt);
    }
    await upsertPackageArchive(pkg.id, patch, pkg.dailySeries);
  }
}
