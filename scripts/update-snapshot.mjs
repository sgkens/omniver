#!/usr/bin/env node
/**
 * Headless snapshot updater for GitLab Scheduled Pipelines / local automation.
 * Reads public/snapshot.json, refreshes live telemetry across tracked packages,
 * and writes updated snapshot data back to public/snapshot.json.
 *
 * Runs with plain Node >= 20 (zero external runtime dependencies).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const snapshotPath = path.resolve(__dirname, '../public/snapshot.json');

/**
 * Performs an HTTP GET request with an abort timeout and returns parsed JSON or `null`.
 *
 * @param {string} url - Target JSON endpoint.
 * @param {number} [timeoutMs=9000] - Request timeout in milliseconds.
 * @returns {Promise<any | null>}
 */
async function getJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PkgPulse-SnapshotSync/1.0',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Performs an HTTP POST request with a JSON body and returns parsed JSON or `null`.
 *
 * @param {string} url - Target JSON endpoint.
 * @param {unknown} body - JSON-serializable payload.
 * @param {number} [timeoutMs=7000] - Request timeout in milliseconds.
 * @returns {Promise<any | null>}
 */
async function postJson(url, body, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'PkgPulse-SnapshotSync/1.0',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Merges incoming per-date channel patches into an existing daily series, keeping the latest 366 days.
 *
 * @param {Array<Record<string, any>>} [existing=[]] - Existing daily data points.
 * @param {Map<string, Record<string, any>>} incomingMap - Map of `YYYY-MM-DD` to channel patches.
 * @returns {Array<Record<string, any>>}
 */
function mergeDaily(existing = [], incomingMap) {
  const byDate = new Map();
  for (const pt of existing) {
    byDate.set(pt.date, { ...pt });
  }
  for (const [date, patch] of incomingMap.entries()) {
    const prev = byDate.get(date) ?? {
      date,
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
    byDate.set(date, { ...prev, ...patch });
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-366);
}

/**
 * Refreshes live telemetry, version metadata, and OSV advisories for a single snapshot package entry.
 *
 * @param {Record<string, any>} pkg - Existing package record from `snapshot.json`.
 * @returns {Promise<Record<string, any>>}
 */
async function refreshPackage(pkg) {
  const incoming = new Map();
  const next = { ...pkg };
  const eco = pkg.ecosystem || 'javascript';

  if (eco === 'javascript' && pkg.channels?.npm) {
    const encoded = encodeURIComponent(pkg.channels.npm);
    const endStr = new Date().toISOString().slice(0, 10);
    const startStr = new Date(Date.now() - 540 * 86400000).toISOString().slice(0, 10);
    const [dl, meta] = await Promise.all([
      getJson(`https://api.npmjs.org/downloads/range/${startStr}:${endStr}/${encoded}`),
      getJson(`https://registry.npmjs.org/${encoded}`),
    ]);
    if (dl?.downloads) {
      for (const r of dl.downloads) {
        const cur = incoming.get(r.day) ?? {};
        incoming.set(r.day, { ...cur, npm: r.downloads });
      }
    }
    const latest = meta?.['dist-tags']?.latest;
    if (latest) {
      next.latestVersion = latest;
      if (meta.versions?.[latest]?.deprecated) next.deprecated = meta.versions[latest].deprecated;
    }
  }

  if (eco === 'javascript' && pkg.channels?.jsdelivr) {
    const target = pkg.channels.jsdelivr.startsWith('gh/')
      ? `gh/${pkg.channels.jsdelivr.slice(3)}`
      : `npm/${pkg.channels.jsdelivr}`;
    const jsd = await getJson(`https://data.jsdelivr.com/v1/stats/packages/${target}?period=all`);
    if (jsd?.hits?.dates) {
      for (const [day, hits] of Object.entries(jsd.hits.dates)) {
        const cur = incoming.get(day) ?? {};
        incoming.set(day, { ...cur, jsdelivr: hits });
      }
    }
  }

  if (eco === 'python' && pkg.channels?.pypi) {
    const stats = await getJson(
      `https://pypistats.org/api/packages/${encodeURIComponent(pkg.channels.pypi)}/overall?mirrors=false`
    );
    if (stats?.data) {
      for (const row of stats.data) {
        if (!row.date || (row.category && row.category !== 'without_mirrors')) continue;
        const cur = incoming.get(row.date) ?? {};
        incoming.set(row.date, { ...cur, pypi: row.downloads });
      }
    }
  }

  if (eco === 'rust' && pkg.channels?.cargo) {
    const dl = await getJson(
      `https://crates.io/api/v1/crates/${encodeURIComponent(pkg.channels.cargo)}/downloads`
    );
    const daily = new Map();
    for (const row of dl?.version_downloads ?? []) {
      if (row.date) daily.set(row.date, (daily.get(row.date) ?? 0) + (row.downloads || 0));
    }
    for (const [day, val] of daily.entries()) {
      const cur = incoming.get(day) ?? {};
      incoming.set(day, { ...cur, cargo: val });
    }
  }

  if (eco === 'ruby' && pkg.channels?.rubygems) {
    const bg = await getJson(
      `https://bestgems.org/api/v1/gems/${encodeURIComponent(pkg.channels.rubygems)}/daily_downloads.json`
    );
    if (Array.isArray(bg)) {
      for (const pt of bg) {
        if (!pt.date || typeof pt.daily_downloads !== 'number') continue;
        const cur = incoming.get(pt.date) ?? {};
        incoming.set(pt.date, { ...cur, rubygems: pt.daily_downloads });
      }
    }
  }

  // Lightweight OSV vulnerability refresh (OSV.dev does not cover Chocolatey or PSGallery)
  const osvEcoMap = {
    javascript: 'npm',
    python: 'PyPI',
    ruby: 'RubyGems',
    rust: 'crates.io',
    php: 'Packagist',
    dotnet: 'NuGet',
  };
  const osvEco = osvEcoMap[eco];
  if (osvEco && next.latestVersion) {
    const osv = await postJson('https://api.osv.dev/v1/query', {
      package: { name: pkg.name, ecosystem: osvEco },
      version: next.latestVersion,
    });
    if (osv && Array.isArray(osv.vulns)) {
      next.advisories = osv.vulns.slice(0, 8).map((v) => ({
        id: v.id || 'OSV',
        summary: v.summary || 'Security advisory reported',
        severity: v.database_specific?.severity?.toUpperCase() || 'UNKNOWN',
        url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id || '')}`,
      }));
    }
  } else if (!osvEco) {
    delete next.advisories;
  }

  if (eco !== 'javascript' && next.channels) {
    const primaryMap = {
      ruby: 'rubygems',
      python: 'pypi',
      rust: 'cargo',
      php: 'composer',
      dotnet: 'nuget',
      chocolatey: 'choco',
      powershell: 'psgallery',
    };
    const primary = primaryMap[eco];
    if (primary) {
      next.channels = { [primary]: next.channels[primary] || next.name };
    }
  }

  next.dailySeries = mergeDaily(pkg.dailySeries, incoming);
  next.lastSyncedAt = new Date().toISOString();
  next.syncSource = 'snapshot';
  return next;
}

async function syncDatabaseMode() {
  const { initDatabase, loadPackagesForSyncFromDb, upsertPackagesBatchInDb, getStorageHealth } = await import('../server/db.ts');
  const { syncPackageLive, runWithConcurrency } = await import('../src/lib/registries.ts');

  await initDatabase();
  const health = await getStorageHealth();
  if (!health.available) {
    throw new Error(`Server database unavailable: ${health.reason || health.driver}`);
  }
  console.log(`Syncing database (${health.label})...`);

  const pageSize = 100;
  let offset = 0;
  let totalSynced = 0;

  while (true) {
    const batch = await loadPackagesForSyncFromDb({ limit: pageSize, offset });
    if (batch.length === 0) break;
    offset += batch.length;

    const updated = [];
    await runWithConcurrency(batch, 3, async (pkg) => {
      console.log(`Syncing ${pkg.name}...`);
      updated.push(await syncPackageLive(pkg));
    });

    if (updated.length > 0) {
      await upsertPackagesBatchInDb(updated, 50);
      totalSynced += updated.length;
    }
    if (batch.length < pageSize) break;
  }

  console.log(`Synced ${totalSynced} packages in ${health.label}`);
}

async function main() {
  if (process.argv.includes('--db')) {
    await syncDatabaseMode();
    return;
  }

  const raw = await fs.readFile(snapshotPath, 'utf8');
  const bundle = JSON.parse(raw);
  if (!Array.isArray(bundle.packages)) {
    throw new Error('Invalid snapshot.json structure');
  }
  const updated = [];
  for (const pkg of bundle.packages) {
    console.log(`Syncing ${pkg.name}...`);
    updated.push(await refreshPackage(pkg));
  }
  const nextBundle = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    packages: updated,
  };
  await fs.writeFile(snapshotPath, `${JSON.stringify(nextBundle, null, 2)}\n`, 'utf8');
  console.log(`Updated ${updated.length} packages in public/snapshot.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
