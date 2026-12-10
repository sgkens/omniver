import type { AppSettings, PackageRecord } from '../src/lib/types.ts';
import { computePackageStats } from '../src/lib/utils.ts';
import {
  filterUndeliveredAlertKeysInDb,
  listRecentAlertsFromDb,
  loadSettingsFromDb,
  recordDeliveredAlertsInDb,
} from './db.ts';

/** Supported alert categories emitted by the evaluator. */
export type AlertKind = 'cve' | 'deprecated' | 'stale' | 'volume_swing';

/** Alert item produced by {@link evaluatePackageAlerts}. */
export interface EvaluatedAlert {
  key: string;
  packageId: string;
  packageName: string;
  kind: AlertKind;
  summary: string;
}

/**
 * Evaluates tracked packages for security advisories, deprecations, stale upstream repositories,
 * and significant 30-day download volume swings.
 *
 * @param packages - Package records to inspect.
 * @param settings - Optional threshold overrides (`alertThresholdPct`, `staleDaysThreshold`).
 * @returns Array of {@link EvaluatedAlert} entries ready for deduplication and dispatch.
 */
export function evaluatePackageAlerts(
  packages: PackageRecord[],
  settings: Partial<AppSettings> = {}
): EvaluatedAlert[] {
  const alerts: EvaluatedAlert[] = [];
  const thresholdPct = settings.alertThresholdPct ?? 30;
  const staleDays = settings.staleDaysThreshold ?? 180;
  const nowMs = Date.now();
  const today = new Date(nowMs).toISOString().slice(0, 10);

  for (const pkg of packages) {
    if (pkg.advisories && pkg.advisories.length > 0) {
      for (const adv of pkg.advisories) {
        alerts.push({
          key: `cve:${pkg.id}:${adv.id}`,
          packageId: pkg.id,
          packageName: pkg.name,
          kind: 'cve',
          summary: `[CVE ${adv.severity ?? 'UNKNOWN'}] ${pkg.name}: ${adv.id} — ${adv.summary}`,
        });
      }
    }

    if (pkg.deprecated) {
      alerts.push({
        key: `dep:${pkg.id}:${pkg.deprecated.slice(0, 40)}`,
        packageId: pkg.id,
        packageName: pkg.name,
        kind: 'deprecated',
        summary: `[Deprecated] ${pkg.name}: ${pkg.deprecated}`,
      });
    }

    if (pkg.repoHealth?.pushedAt) {
      const pushedMs = Date.parse(pkg.repoHealth.pushedAt);
      if (Number.isFinite(pushedMs)) {
        const ageDays = Math.floor((nowMs - pushedMs) / 86400_000);
        if (ageDays >= staleDays) {
          alerts.push({
            key: `stale:${pkg.id}:${pkg.repoHealth.pushedAt.slice(0, 7)}`,
            packageId: pkg.id,
            packageName: pkg.name,
            kind: 'stale',
            summary: `[Stale Repo] ${pkg.name}: no upstream push in ${ageDays} days`,
          });
        }
      }
    }

    const stats = computePackageStats(pkg, 30);
    if (stats.prev30d > 0 && Math.abs(stats.trendPct) >= thresholdPct) {
      const dir = stats.trendPct > 0 ? '+' : '';
      alerts.push({
        key: `swing:${pkg.id}:${today}`,
        packageId: pkg.id,
        packageName: pkg.name,
        kind: 'volume_swing',
        summary: `[Volume Swing] ${pkg.name}: ${dir}${stats.trendPct.toFixed(1)}% 30d change`,
      });
    }
  }

  return alerts;
}

/**
 * Evaluates packages, filters out already-delivered alert keys, and posts a digest
 * to the configured webhook URL when alerts are enabled.
 *
 * @param packages - Package records to evaluate.
 * @param webhookOverride - Optional explicit webhook URL overriding DB/env settings.
 * @returns Summary of evaluated count, dispatched count, and whether a webhook is configured.
 */
export async function dispatchPendingAlerts(
  packages: PackageRecord[],
  webhookOverride?: string
): Promise<{ evaluated: number; dispatched: number; webhookConfigured: boolean }> {
  const settings = await loadSettingsFromDb();
  const webhookUrl = (
    webhookOverride ||
    settings.webhookUrl ||
    process.env.ALERT_WEBHOOK_URL ||
    ''
  ).trim();

  const evaluated = evaluatePackageAlerts(packages, settings);
  if (evaluated.length === 0) {
    return { evaluated: 0, dispatched: 0, webhookConfigured: Boolean(webhookUrl) };
  }

  const undeliveredKeys = await filterUndeliveredAlertKeysInDb(evaluated.map((a) => a.key));
  const pending = evaluated.filter((a) => undeliveredKeys.has(a.key));
  if (pending.length === 0) {
    return { evaluated: evaluated.length, dispatched: 0, webhookConfigured: Boolean(webhookUrl) };
  }

  if (!webhookUrl || (!settings.alertsEnabled && !process.env.ALERT_WEBHOOK_URL && !webhookOverride)) {
    return { evaluated: evaluated.length, dispatched: 0, webhookConfigured: Boolean(webhookUrl) };
  }

  const lines = pending.slice(0, 20).map((a) => `• ${a.summary}`);
  if (pending.length > 20) {
    lines.push(`…and ${pending.length - 20} more alerts.`);
  }

  const payload = {
    text: `PkgPulse Alert Digest (${pending.length} new)\n${lines.join('\n')}`,
    source: 'pkgpulse',
    count: pending.length,
    alerts: pending.slice(0, 50),
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(webhookUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { evaluated: evaluated.length, dispatched: 0, webhookConfigured: true };
    }
  } catch {
    return { evaluated: evaluated.length, dispatched: 0, webhookConfigured: true };
  }

  await recordDeliveredAlertsInDb(
    pending.map((a) => ({
      key: a.key,
      packageId: a.packageId,
      kind: a.kind,
      summary: a.summary,
    }))
  );

  return { evaluated: evaluated.length, dispatched: pending.length, webhookConfigured: true };
}

export { listRecentAlertsFromDb };
