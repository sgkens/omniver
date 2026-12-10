import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DailyMetricPoint, PackageRecord } from '../src/lib/types.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgpulse-sched-db-'));
process.env.STORAGE_DRIVER = 'sqlite';
process.env.ALLOW_EXTERNAL_SQLITE_PATH = '1';
process.env.SQLITE_PATH = path.join(tmpDir, 'sched-test.db');

const db = await import('../server/db.ts');
const scheduler = await import('../server/scheduler.ts');

function buildLongSeries(daysCount: number): DailyMetricPoint[] {
  const out: DailyMetricPoint[] = [];
  const start = Date.UTC(2024, 0, 1);
  for (let i = 0; i < daysCount; i++) {
    const date = new Date(start + i * 86400_000).toISOString().slice(0, 10);
    out.push({
      date,
      npm: 100 + i,
      jsr: 0,
      jsdelivr: 20,
      umd: 0,
      rubygems: 0,
      pypi: 0,
      cargo: 0,
      composer: 0,
      nuget: 0,
      choco: 0,
      psgallery: 0,
    });
  }
  return out;
}

describe('server/scheduler & server/db archive/settings/alerts', () => {
  beforeAll(async () => {
    db.resetDatabaseForTests();
    await db.initDatabase();
  });

  afterAll(() => {
    scheduler.stopScheduler();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates package IDs and persists/loads settings', async () => {
    expect(db.validatePackageId('pkg-123_abc')).toBe(true);
    expect(db.validatePackageId('')).toBe(false);
    expect(db.validatePackageId('a'.repeat(181))).toBe(false);

    await db.saveSettingsToDb({
      theme: 'dark',
      accent: 'teal',
      defaultWindowDays: 30,
      autoSyncOnLoad: false,
      autoSyncIntervalHours: 12,
      alertsEnabled: true,
      alertThresholdPct: 25,
      staleDaysThreshold: 90,
      webhookUrl: 'https://hooks.example.test/pkgpulse',
    });

    const loaded = await db.loadSettingsFromDb();
    expect(loaded.theme).toBe('dark');
    expect(loaded.accent).toBe('teal');
    expect(loaded.autoSyncIntervalHours).toBe(12);
    expect(loaded.alertThresholdPct).toBe(25);
  });

  it('stores, queries, exports, imports, and deletes archive history', async () => {
    const longSeries = buildLongSeries(400);
    const pkg: PackageRecord = {
      id: 'archive-pkg-1',
      name: 'vite',
      ecosystem: 'javascript',
      scope: 'build',
      description: 'Frontend tooling',
      channels: { npm: 'vite' },
      latestVersion: '8.3.0',
      dailySeries: longSeries.slice(-365),
      lastSyncedAt: new Date().toISOString(),
    };
    await db.upsertPackageInDb(pkg);

    const coldEntries: Array<[string, Partial<DailyMetricPoint>]> = longSeries
      .slice(0, 35)
      .map((pt) => [pt.date, pt]);
    const { hotSeries, meta } = await db.upsertPackageArchiveInDb(
      pkg.id,
      coldEntries,
      pkg.dailySeries
    );
    expect(hotSeries.length).toBe(365);
    expect(meta.coldDays).toBe(35);
    expect(meta.archivedMonths).toBeGreaterThan(0);

    const loadedMeta = await db.getPackageArchiveMetaFromDb(pkg.id);
    expect(loadedMeta?.coldDays).toBe(35);

    const allMeta = await db.listAllArchiveMetaFromDb();
    expect(allMeta[pkg.id]?.packageId).toBe(pkg.id);

    const cold = await db.loadPackageColdDailyFromDb(pkg.id);
    expect(cold.length).toBe(35);

    const monthly = await db.loadPackageMonthlyFromDb(pkg.id);
    expect(monthly.length).toBe(meta.archivedMonths);

    const exported = await db.exportFullArchiveFromDb();
    expect(exported.archiveDaily.length).toBe(35);

    await db.clearAllArchiveInDb();
    expect((await db.loadPackageColdDailyFromDb(pkg.id)).length).toBe(0);

    await db.importArchiveInDb([pkg], exported.archiveDaily, exported.archiveMeta, 'replace');
    expect((await db.loadPackageColdDailyFromDb(pkg.id)).length).toBe(35);

    await db.deletePackageInDb(pkg.id);
    expect(await db.loadPackageByIdFromDb(pkg.id)).toBeNull();
  });

  it('deduplicates and lists delivered alerts', async () => {
    const undelivered = await db.filterUndeliveredAlertKeysInDb(['k1', 'k2']);
    expect(undelivered.has('k1')).toBe(true);
    expect(undelivered.has('k2')).toBe(true);

    await db.recordDeliveredAlertsInDb([
      { key: 'k1', packageId: 'pkg-1', kind: 'cve', summary: 'CVE-2026-0001' },
    ]);

    const remaining = await db.filterUndeliveredAlertKeysInDb(['k1', 'k2']);
    expect(remaining.has('k1')).toBe(false);
    expect(remaining.has('k2')).toBe(true);

    const recent = await db.listRecentAlertsFromDb(10);
    expect(recent.length).toBe(1);
    expect(recent[0]?.alert_key).toBe('k1');
  });

  it('manages scheduler intervals and initializes from env/DB settings', async () => {
    const prevCron = process.env.AUTO_SYNC_CRON_HOURS;
    process.env.AUTO_SYNC_CRON_HOURS = '12';
    try {
      const initialized = await scheduler.initScheduler();
      expect(initialized.enabled).toBe(true);
      expect(initialized.intervalHours).toBe(12);
    } finally {
      if (prevCron === undefined) delete process.env.AUTO_SYNC_CRON_HOURS;
      else process.env.AUTO_SYNC_CRON_HOURS = prevCron;
    }

    const updated = scheduler.updateSchedulerInterval(24);
    expect(updated.enabled).toBe(true);
    expect(updated.intervalHours).toBe(24);
    expect(updated.nextRunAt).toBeTruthy();

    scheduler.stopScheduler();
    const stopped = scheduler.getSchedulerStatus();
    expect(stopped.enabled).toBe(false);
    expect(stopped.intervalHours).toBe(0);
    expect(stopped.nextRunAt).toBeNull();
  });
});
