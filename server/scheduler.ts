import { loadSettingsFromDb } from './db.ts';
import { getServerSyncStatus, startServerSyncJob } from './syncQueue.ts';

/** Current state of the background auto-sync scheduler. */
export interface SchedulerStatus {
  enabled: boolean;
  intervalHours: number;
  lastTriggeredAt: string | null;
  nextRunAt: string | null;
}

let intervalHours = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let lastTriggeredAt: string | null = null;
let nextRunAt: string | null = null;

function clearTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

/**
 * Returns a snapshot of the current background sync scheduler status.
 *
 * @returns Current {@link SchedulerStatus}.
 */
export function getSchedulerStatus(): SchedulerStatus {
  return {
    enabled: intervalHours > 0,
    intervalHours,
    lastTriggeredAt,
    nextRunAt,
  };
}

/**
 * Configures (or disables when `hours <= 0`) the recurring background sync interval,
 * clamped to at most 168 hours (7 days).
 *
 * @param hours - Sync interval in hours.
 * @returns Updated {@link SchedulerStatus}.
 */
export function updateSchedulerInterval(hours: number): SchedulerStatus {
  clearTimer();
  const safeHours = Number.isFinite(hours) && hours > 0 ? Math.min(168, Math.floor(hours)) : 0;
  intervalHours = safeHours;

  if (safeHours === 0) {
    nextRunAt = null;
    return getSchedulerStatus();
  }

  const periodMs = safeHours * 3600_000;
  nextRunAt = new Date(Date.now() + periodMs).toISOString();

  timer = setInterval(() => {
    const syncState = getServerSyncStatus();
    if (!syncState.running) {
      lastTriggeredAt = new Date().toISOString();
      nextRunAt = new Date(Date.now() + periodMs).toISOString();
      void startServerSyncJob({ staleHours: safeHours, concurrency: 3, delayMs: 200 });
    }
  }, periodMs);

  // Never keep Node process alive solely for the background timer
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return getSchedulerStatus();
}

/**
 * Initializes the scheduler on server startup from `AUTO_SYNC_CRON_HOURS` or persisted DB settings.
 *
 * @returns Initialized {@link SchedulerStatus}.
 */
export async function initScheduler(): Promise<SchedulerStatus> {
  const envHours = Number(process.env.AUTO_SYNC_CRON_HOURS || '0');
  if (Number.isFinite(envHours) && envHours > 0) {
    return updateSchedulerInterval(envHours);
  }
  try {
    const settings = await loadSettingsFromDb();
    if (settings.autoSyncIntervalHours && settings.autoSyncIntervalHours > 0) {
      return updateSchedulerInterval(settings.autoSyncIntervalHours);
    }
  } catch {
    // Ignore DB unavailable during boot
  }
  return getSchedulerStatus();
}

/**
 * Stops the background sync timer and resets the scheduler interval to disabled.
 */
export function stopScheduler(): void {
  clearTimer();
  intervalHours = 0;
  nextRunAt = null;
}
