import { syncPackageLive, runWithConcurrency } from '../src/lib/registries.ts';
import type { PackageRecord } from '../src/lib/types.ts';
import { dispatchPendingAlerts } from './alerts.ts';
import {
  countPackagesInDb,
  loadPackagesForSyncFromDb,
  upsertPackagesBatchInDb,
} from './db.ts';

/** Options for starting a background server-side package sync job. */
export interface ServerSyncOptions {
  packageIds?: string[];
  staleHours?: number;
  concurrency?: number;
  delayMs?: number;
}

/** Live progress and status snapshot for the background sync queue. */
export interface ServerSyncStatus {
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

const state: ServerSyncStatus = {
  running: false,
  jobId: null,
  total: 0,
  completed: 0,
  failed: 0,
  currentPackage: null,
  startedAt: null,
  finishedAt: null,
  cancelled: false,
  lastError: null,
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Returns a shallow copy of the current background sync job status.
 *
 * @returns Current {@link ServerSyncStatus}.
 */
export function getServerSyncStatus(): ServerSyncStatus {
  return { ...state };
}

/**
 * Requests cooperative cancellation of the currently running server sync job.
 *
 * @returns Updated {@link ServerSyncStatus}.
 */
export function cancelServerSyncJob(): ServerSyncStatus {
  if (state.running) {
    state.cancelled = true;
  }
  return getServerSyncStatus();
}

/**
 * Starts an asynchronous background sync job for all, stale, or specified packages.
 * If a job is already running, returns the active status without starting a duplicate.
 *
 * @param options - Concurrency, delay, stale-window, and package ID filter options.
 * @returns Initial {@link ServerSyncStatus} for the job.
 */
export async function startServerSyncJob(options: ServerSyncOptions = {}): Promise<ServerSyncStatus> {
  if (state.running) {
    return getServerSyncStatus();
  }

  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? 3)));
  const delayMs = Math.max(0, Math.min(5000, Math.floor(options.delayMs ?? 150)));
  const staleBeforeIso =
    typeof options.staleHours === 'number' && options.staleHours > 0
      ? new Date(Date.now() - options.staleHours * 3600_000).toISOString()
      : undefined;
  const packageIds = Array.isArray(options.packageIds) && options.packageIds.length > 0
    ? options.packageIds
    : undefined;

  const totalCount = packageIds ? packageIds.length : await countPackagesInDb();

  state.running = true;
  state.jobId = `sync_${Date.now().toString(36)}`;
  state.total = totalCount;
  state.completed = 0;
  state.failed = 0;
  state.currentPackage = null;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.cancelled = false;
  state.lastError = null;

  void (async () => {
    try {
      const pageSize = 100;
      let offset = 0;

      while (!state.cancelled) {
        const batch = await loadPackagesForSyncFromDb({
          packageIds,
          staleBeforeIso,
          limit: pageSize,
          offset,
        });
        if (batch.length === 0) break;

        // When filtering by staleBeforeIso, synced rows drop out of the stale window,
        // so only advance offset when iterating an unfiltered set.
        if (!staleBeforeIso) {
          offset += batch.length;
        }

        const updated: PackageRecord[] = [];
        await runWithConcurrency(batch, concurrency, async (pkg) => {
          if (state.cancelled) return;
          state.currentPackage = pkg.name;
          try {
            const synced = await syncPackageLive(pkg);
            updated.push(synced);
            state.completed += 1;
          } catch (err) {
            state.failed += 1;
            state.lastError = err instanceof Error ? err.message : 'Sync failed';
          }
          if (delayMs > 0 && !state.cancelled) {
            await sleep(delayMs);
          }
        });

        if (updated.length > 0) {
          await upsertPackagesBatchInDb(updated, 50);
          await dispatchPendingAlerts(updated).catch(() => {});
        }

        if (packageIds || batch.length < pageSize) break;
      }
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : 'Background sync job failed';
    } finally {
      state.running = false;
      state.currentPackage = null;
      state.finishedAt = new Date().toISOString();
    }
  })();

  return getServerSyncStatus();
}
