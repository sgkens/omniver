<script lang="ts">
  import { Award, Check, Copy, Database, Download, FileSpreadsheet, FileText, RotateCcw, Upload } from 'lucide-svelte';
  import { inView } from '../lib/actions';
  import {
    exportFullArchiveData,
    loadMergedPackageDailySeries,
  } from '../lib/historyArchive';
  import type {
    AppSettings,
    DailyMetricPoint,
    HistoryDailyRow,
    PackageRecord,
    SnapshotBundle,
    StorageBackendInfo,
    StorageBreakdown,
  } from '../lib/types';
  import {
    buildMarkdownReport,
    buildMonthlyCsv,
    buildTimeSeriesCsv,
    computePackageHealth,
    computePackageStats,
    formatCompact,
  } from '../lib/utils';

  interface Props {
    packages: PackageRecord[];
    settings: AppSettings;
    isOnline: boolean;
    storageKb: number;
    storageBreakdown?: StorageBreakdown;
    storageBackend?: StorageBackendInfo;
    onUpdateSettings: (next: AppSettings) => void;
    onImportPackages: (incoming: PackageRecord[], archiveDaily?: HistoryDailyRow[]) => void;
    onResetDefaultSnapshot: () => void;
  }

  let {
    packages,
    settings,
    isOnline,
    storageKb,
    storageBreakdown,
    storageBackend,
    onUpdateSettings,
    onImportPackages,
    onResetDefaultSnapshot,
  }: Props = $props();

  let copiedCi = $state(false);
  let copiedBadge = $state(false);
  let ciMode = $state<'pages' | 'scheduled' | 'github'>('scheduled');
  let importMessage = $state('');
  let confirmReset = $state(false);
  let exportingArchive = $state(false);

  let badgePkgId = $state<string>('');
  let badgeMetric = $state<'volume' | 'version' | 'health'>('volume');

  $effect(() => {
    if (!badgePkgId && packages.length > 0) {
      badgePkgId = packages[0].id;
    }
  });

  const badgePackage = $derived(
    packages.find((p) => p.id === badgePkgId) ?? packages[0] ?? null
  );

  const totalSeriesPoints = $derived(
    packages.reduce((acc, p) => acc + p.dailySeries.length, 0)
  );
  const totalReleases = $derived(
    packages.reduce((acc, p) => acc + p.releases.length, 0)
  );

  const pagesUrl = $derived(
    `https://${settings.gitlabNamespace.trim() || 'your-username'}.gitlab.io/${settings.gitlabRepo.trim() || 'pkgpulse-analytics'}/`
  );

  const gitlabCiYaml = $derived.by(() => {
    const repo = settings.gitlabRepo.trim() || 'pkgpulse-analytics';
    if (ciMode === 'github') {
      return `name: Sync & Deploy PkgPulse

on:
  push:
    branches: [main]
  schedule:
    - cron: "0 6 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pages: write
  id-token: write

jobs:
  sync:
    if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
      - run: node scripts/update-snapshot.mjs
      - run: |
          git config user.name "PkgPulse Bot"
          git config user.email "ci@pkgpulse.local"
          git add public/snapshot.json
          git diff --cached --quiet || git commit -m "chore(snapshot): automated telemetry sync"
          git push

  deploy:
    needs: sync
    if: always()
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
      - run: npm ci
      - run: VITE_BASE="/${repo}/" npm run build
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
      - id: deployment
        uses: actions/deploy-pages@v4`;
    }
    if (ciMode === 'pages') {
      return `image: node:22-alpine

cache:
  paths:
    - node_modules/

pages:
  stage: deploy
  script:
    - npm ci
    - VITE_BASE="/${repo}/" npm run build
    - rm -rf public
    - mv dist public
  artifacts:
    paths:
      - public
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;
    }

    return `image: node:22-alpine

stages:
  - sync
  - deploy

cache:
  paths:
    - node_modules/

snapshot-sync:
  stage: sync
  script:
    - node scripts/update-snapshot.mjs
    - git config user.name "PkgPulse Bot"
    - git config user.email "ci@pkgpulse.local"
    - git add public/snapshot.json
    - git diff --cached --quiet || git commit -m "chore(snapshot): automated telemetry sync"
    - git push "https://oauth2:\${CI_JOB_TOKEN}@\${CI_SERVER_HOST}/\${CI_PROJECT_PATH}.git" HEAD:$CI_DEFAULT_BRANCH
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"

pages:
  stage: deploy
  script:
    - npm ci
    - VITE_BASE="/${repo}/" npm run build
    - rm -rf public
    - mv dist public
  artifacts:
    paths:
      - public
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;
  });

  const badgeSnippet = $derived.by(() => {
    if (!badgePackage) return '';
    const stats = computePackageStats(badgePackage, 30);
    const health = computePackageHealth(badgePackage);
    let label = 'pkgpulse';
    let value = `v${badgePackage.latestVersion}`;
    let color = '2563eb';

    if (badgeMetric === 'volume') {
      label = `${badgePackage.name} 30d`;
      value = formatCompact(stats.total30d);
      color = '0d9488';
    } else if (badgeMetric === 'version') {
      label = `${badgePackage.name}`;
      value = `v${badgePackage.latestVersion}`;
      color = '2563eb';
    } else {
      label = `${badgePackage.name} health`;
      value = `${health.score}/100`;
      color = health.score >= 75 ? '16a34a' : health.score >= 50 ? 'd97706' : 'dc2626';
    }

    const encodedLabel = encodeURIComponent(label.replace(/-/g, '--'));
    const encodedValue = encodeURIComponent(value.replace(/-/g, '--'));
    const imgUrl = `https://img.shields.io/badge/${encodedLabel}-${encodedValue}-${color}?style=flat-square`;
    const targetUrl = `${pagesUrl}#pkg/${encodeURIComponent(badgePackage.id)}`;
    return `[![${label}](${imgUrl})](${targetUrl})`;
  });

  const badgePreviewUrl = $derived.by(() => {
    const m = badgeSnippet.match(/\((https:\/\/img\.shields\.io\/badge\/[^)]+)\)/);
    return m?.[1] ?? '';
  });

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportSnapshotJson() {
    const bundle: SnapshotBundle = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      packages,
    };
    downloadFile('snapshot.json', JSON.stringify(bundle, null, 2), 'application/json');
  }

  async function exportFullArchiveJson() {
    if (exportingArchive) return;
    exportingArchive = true;
    try {
      const { archiveDaily, archiveMeta } = await exportFullArchiveData();
      const bundle: SnapshotBundle = {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        packages,
        archiveDaily,
        archiveMeta,
      };
      downloadFile(
        `pkgpulse-full-archive-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(bundle),
        'application/json'
      );
    } finally {
      exportingArchive = false;
    }
  }

  function exportSummaryCsv() {
    const header = [
      'package',
      'ecosystem',
      'scope',
      'latest_version',
      'health_score',
      'advisories',
      'stars',
      'npm_30d',
      'jsr_30d',
      'jsdelivr_30d',
      'umd_30d',
      'rubygems_30d',
      'pypi_30d',
      'cargo_30d',
      'composer_30d',
      'nuget_30d',
      'choco_30d',
      'psgallery_30d',
      'total_30d',
      'trend_pct',
      'last_synced',
    ].join(',');
    const rows = packages.map((pkg) => {
      const s = computePackageStats(pkg, 30);
      const h = computePackageHealth(pkg);
      return [
        `"${pkg.name.replace(/"/g, '""')}"`,
        `"${pkg.ecosystem ?? 'javascript'}"`,
        `"${pkg.scope.replace(/"/g, '""')}"`,
        `"${pkg.latestVersion}"`,
        h.score,
        pkg.advisories?.length ?? 0,
        pkg.repoHealth?.stars ?? '',
        s.npm30d,
        s.jsr30d,
        s.jsdelivr30d,
        s.umd30d,
        s.rubygems30d,
        s.pypi30d,
        s.cargo30d,
        s.composer30d,
        s.nuget30d,
        s.choco30d,
        s.psgallery30d,
        s.total30d,
        s.trendPct.toFixed(1),
        `"${pkg.lastSyncedAt ?? ''}"`,
      ].join(',');
    });
    downloadFile(
      `pkgpulse-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join('\n'),
      'text/csv'
    );
  }

  async function buildAllPackageSeriesMap(): Promise<Map<string, DailyMetricPoint[]>> {
    const map = new Map<string, DailyMetricPoint[]>();
    const rows = await Promise.all(
      packages.map(async (pkg) => [pkg.id, await loadMergedPackageDailySeries(pkg, 'all')] as const)
    );
    for (const [id, series] of rows) {
      map.set(id, series);
    }
    return map;
  }

  async function exportDailyCsv() {
    if (exportingArchive) return;
    exportingArchive = true;
    try {
      const overrides = await buildAllPackageSeriesMap();
      downloadFile(
        `pkgpulse-daily-series-${new Date().toISOString().slice(0, 10)}.csv`,
        buildTimeSeriesCsv(packages, overrides),
        'text/csv'
      );
    } finally {
      exportingArchive = false;
    }
  }

  async function exportMonthlyCsv() {
    if (exportingArchive) return;
    exportingArchive = true;
    try {
      const overrides = await buildAllPackageSeriesMap();
      downloadFile(
        `pkgpulse-monthly-${new Date().toISOString().slice(0, 10)}.csv`,
        buildMonthlyCsv(packages, overrides),
        'text/csv'
      );
    } finally {
      exportingArchive = false;
    }
  }

  function exportMarkdown() {
    downloadFile(
      `pkgpulse-report-${new Date().toISOString().slice(0, 10)}.md`,
      buildMarkdownReport(packages),
      'text/markdown'
    );
  }

  async function handleFileImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SnapshotBundle | PackageRecord[];
      const incoming = Array.isArray(parsed) ? parsed : parsed.packages;
      const archiveDaily = Array.isArray(parsed) ? undefined : parsed.archiveDaily;
      if (!Array.isArray(incoming)) {
        importMessage = 'Invalid snapshot JSON structure.';
        return;
      }
      onImportPackages(incoming, archiveDaily);
      const coldNote = archiveDaily?.length ? ` + ${archiveDaily.length} cold archive rows` : '';
      importMessage = `Imported ${incoming.length} packages${coldNote} into local IndexedDB.`;
    } catch {
      importMessage = 'Could not parse selected JSON file.';
    } finally {
      input.value = '';
    }
  }

  async function copyCi() {
    try {
      await navigator.clipboard.writeText(gitlabCiYaml);
      copiedCi = true;
      setTimeout(() => (copiedCi = false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function copyBadge() {
    if (!badgeSnippet) return;
    try {
      await navigator.clipboard.writeText(badgeSnippet);
      copiedBadge = true;
      setTimeout(() => (copiedBadge = false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }
</script>

<div class="space-y-6">
  <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
    <!-- Offline Storage, Snapshots & Time-Series Exports -->
    <section use:inView={{ delay: 0 }} class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
        Persistent Storage & Data Exports
      </h2>
      <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
        {storageBackend?.mode === 'server'
          ? `Active backend: ${storageBackend.label} (mirrored to browser IndexedDB for offline fallback).`
          : 'Running in static/offline mode — series, advisories, and releases persist in browser IndexedDB and export to JSON, CSV, or Markdown.'}
      </p>

      <div class="mt-4 grid grid-cols-3 gap-3">
        <div class="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">Storage Engine</div>
          <div class="mt-1 truncate text-xs font-semibold text-slate-900 dark:text-slate-100" title={storageBackend?.label ?? 'Browser IndexedDB'}>
            {storageBackend?.mode === 'server'
              ? `${storageBackend.driver.toUpperCase()} (${isOnline ? 'Synced' : 'Offline'})`
              : isOnline
                ? 'IndexedDB (Static)'
                : 'IndexedDB (Offline)'}
          </div>
        </div>
        <div class="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">Segmented Store</div>
          <div class="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {storageBreakdown?.hotKb ?? storageKb} KB hot · {storageBreakdown?.coldKb ?? 0} KB cold
          </div>
        </div>
        <div class="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">Stored Days & Releases</div>
          <div class="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {totalSeriesPoints} hot · {storageBreakdown?.archivedDailyRows ?? 0} cold · {totalReleases} rel
          </div>
        </div>
      </div>

      <div class="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        <div class="text-xs font-medium text-slate-800 dark:text-slate-200">
          Export & Bake for Static Hosting
        </div>
        <p class="text-[11px] text-slate-500 dark:text-slate-400">
          Export slim <code class="font-mono text-slate-700 dark:text-slate-300">snapshot.json</code> for static Pages boot, download the complete multi-year archive bundle, or export full CSV/Markdown reports.
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            onclick={exportSnapshotJson}
            class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-3 py-2 text-xs font-medium text-white hover:bg-[var(--accent-700)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download class="h-3.5 w-3.5" /> snapshot.json
          </button>
          <button
            type="button"
            onclick={exportFullArchiveJson}
            disabled={exportingArchive}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Database class="h-3.5 w-3.5" /> Full Archive JSON
          </button>
          <button
            type="button"
            onclick={exportSummaryCsv}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FileSpreadsheet class="h-3.5 w-3.5" /> 30d Summary CSV
          </button>
          <button
            type="button"
            onclick={exportDailyCsv}
            disabled={exportingArchive}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FileSpreadsheet class="h-3.5 w-3.5" /> Full Daily CSV
          </button>
          <button
            type="button"
            onclick={exportMonthlyCsv}
            disabled={exportingArchive}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FileSpreadsheet class="h-3.5 w-3.5" /> Full Monthly CSV
          </button>
          <button
            type="button"
            onclick={exportMarkdown}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FileText class="h-3.5 w-3.5" /> Markdown Report
          </button>
          <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
            <Upload class="h-3.5 w-3.5" /> Import JSON
            <input type="file" accept=".json,application/json" onchange={handleFileImport} class="sr-only" />
          </label>
        </div>

        {#if importMessage}
          <p class="text-xs text-emerald-600 dark:text-emerald-400">{importMessage}</p>
        {/if}
      </div>

      <div class="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
        {#if !confirmReset}
          <button
            type="button"
            onclick={() => (confirmReset = true)}
            class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
          >
            <RotateCcw class="h-3.5 w-3.5" /> Reload Initial Seed Snapshot
          </button>
        {:else}
          <div class="flex items-center gap-2">
            <span class="text-xs text-amber-600 dark:text-amber-400">Replace local store with default seed?</span>
            <button
              type="button"
              onclick={() => {
                onResetDefaultSnapshot();
                confirmReset = false;
              }}
              class="rounded bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-700 cursor-pointer"
            >
              Confirm Reset
            </button>
            <button
              type="button"
              onclick={() => (confirmReset = false)}
              class="rounded px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        {/if}
      </div>
    </section>

    <!-- GitLab Pages Static Deployment & Scheduled Sync Config -->
    <section use:inView={{ delay: 75 }} class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            GitLab Pages & Scheduled Sync
          </h2>
          <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Includes <code class="font-mono">scripts/update-snapshot.mjs</code> for self-updating scheduled GitLab pipelines.
          </p>
        </div>

        <div class="flex items-center gap-2">
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onclick={() => (ciMode = 'scheduled')}
              class="rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer {ciMode === 'scheduled'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              Auto-Sync + Pages
            </button>
            <button
              type="button"
              onclick={() => (ciMode = 'pages')}
              class="rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer {ciMode === 'pages'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              Pages Only
            </button>
            <button
              type="button"
              onclick={() => (ciMode = 'github')}
              class="rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer {ciMode === 'github'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              GitHub Actions
            </button>
          </div>

          <button
            type="button"
            onclick={copyCi}
            class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            {#if copiedCi}
              <Check class="h-3.5 w-3.5 text-emerald-600" /> Copied
            {:else}
              <Copy class="h-3.5 w-3.5" /> Copy YAML
            {/if}
          </button>
        </div>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
          GitLab Namespace / Group
          <input
            type="text"
            value={settings.gitlabNamespace}
            oninput={(e) =>
              onUpdateSettings({
                ...settings,
                gitlabNamespace: (e.currentTarget as HTMLInputElement).value,
              })}
            class="mt-1 h-8 w-full rounded border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
        <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
          Repository Slug (Pages Base Path)
          <input
            type="text"
            value={settings.gitlabRepo}
            oninput={(e) =>
              onUpdateSettings({
                ...settings,
                gitlabRepo: (e.currentTarget as HTMLInputElement).value,
              })}
            class="mt-1 h-8 w-full rounded border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
      </div>

      <div class="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
        Target URL: <code class="font-mono text-slate-700 dark:text-slate-300">{pagesUrl}</code>
      </div>

      <pre class="smooth-scroll mt-3 max-h-64 overflow-auto rounded-md border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-800">{gitlabCiYaml}</pre>
    </section>
  </div>

  <!-- Readme Shield Badge Generator -->
  {#if packages.length > 0 && badgePackage}
    <section use:inView={{ delay: 90 }} class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex items-center gap-2">
          <Award class="h-4 w-4 text-[var(--accent-text)]" />
          <div>
            <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
              README Shield Badge Generator
            </h2>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">
              Copy Markdown telemetry badges linking directly to your hosted PkgPulse package view
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select
            bind:value={badgePkgId}
            aria-label="Select package for badge"
            class="h-8 rounded border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            {#each packages as pkg (pkg.id)}
              <option value={pkg.id}>{pkg.name}</option>
            {/each}
          </select>

          <select
            bind:value={badgeMetric}
            aria-label="Select badge metric"
            class="h-8 rounded border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="volume">30d Volume</option>
            <option value="version">Latest Version</option>
            <option value="health">Health Score</option>
          </select>

          <button
            type="button"
            onclick={copyBadge}
            class="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            {#if copiedBadge}
              <Check class="h-3.5 w-3.5 text-emerald-600" /> Copied
            {:else}
              <Copy class="h-3.5 w-3.5" /> Copy Markdown
            {/if}
          </button>
        </div>
      </div>

      <div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        {#if badgePreviewUrl}
          <img src={badgePreviewUrl} alt="PkgPulse shield preview" class="h-5 w-auto shrink-0" />
        {/if}
        <code class="smooth-scroll flex-1 overflow-x-auto rounded border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
          {badgeSnippet}
        </code>
      </div>
    </section>
  {/if}

  <!-- Self-Hosted Server Persistence Options -->
  <section use:inView={{ delay: 110 }} class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
    <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
      Deployment Persistence Modes (Pages vs Self-Hosted Server)
    </h2>
    <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
      PkgPulse auto-selects server persistence when running via <code class="font-mono">npm start</code> (<code class="font-mono">server.ts</code>), or falls back seamlessly to browser IndexedDB on static GitHub/GitLab Pages.
    </p>
    <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
      <div class="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">1. Local SQLite (Default)</div>
        <p class="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Zero-config file database at <code class="font-mono">./data/pkgpulse.db</code> (override with <code class="font-mono">SQLITE_PATH</code>). Ideal for Docker or single-server deployments.
        </p>
      </div>
      <div class="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">2. Turso Cloud (libSQL)</div>
        <p class="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Set <code class="font-mono">TURSO_DATABASE_URL</code> and <code class="font-mono">TURSO_AUTH_TOKEN</code> on the server to share persistent SQLite across stateless containers.
        </p>
      </div>
      <div class="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
        <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">3. PostgreSQL (Optional)</div>
        <p class="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Set <code class="font-mono">DATABASE_URL=postgresql://...</code> (plus optional <code class="font-mono">PG_SSL=true</code>) for Cloud SQL, Neon, or managed Postgres clusters.
        </p>
      </div>
    </div>
  </section>
</div>
