<script lang="ts">
  import ApexCharts, { type ApexOptions } from 'apexcharts';
  import {
    Activity,
    BarChart3,
    BookOpen,
    Clock,
    Database,
    Globe,
    Layers,
    PieChart,
    RefreshCw,
    Server,
    Trash2,
    Wifi,
    WifiOff,
  } from 'lucide-svelte';
  import { onMount } from 'svelte';
  import { inView } from '../lib/actions';
  import { clearApiMetrics, loadApiMetrics, subscribeApiMetrics } from '../lib/apiMetrics';
  import type {
    ApiMetricsBundle,
    AppSettings,
    HistoryDailyRow,
    PackageRecord,
    StorageBackendInfo,
    StorageBreakdown,
  } from '../lib/types';
  import { formatCompact, formatNumber, formatRelativeDate } from '../lib/utils';
  import GitLabOfflineView from './GitLabOfflineView.svelte';

  interface Props {
    packages: PackageRecord[];
    settings: AppSettings;
    isOnline: boolean;
    storageKb: number;
    storageBreakdown?: StorageBreakdown;
    storageBackend?: StorageBackendInfo;
    dark?: boolean;
    syncing?: boolean;
    initialTab?: 'telemetry' | 'docs';
    onUpdateSettings: (next: AppSettings) => void;
    onImportPackages: (incoming: PackageRecord[], archiveDaily?: HistoryDailyRow[]) => Promise<void>;
    onResetDefaultSnapshot: () => void;
    onSyncAll?: () => void;
  }

  let {
    packages,
    settings,
    isOnline,
    storageKb,
    storageBreakdown,
    storageBackend,
    dark = false,
    syncing = false,
    initialTab = 'telemetry',
    onUpdateSettings,
    onImportPackages,
    onResetDefaultSnapshot,
    onSyncAll,
  }: Props = $props();

  let activeTab = $state<'telemetry' | 'docs'>('telemetry');
  let metrics = $state<ApiMetricsBundle>(loadApiMetrics());
  let hitsChartType = $state<'bar' | 'stackedBar'>('stackedBar');
  let breakdownChartType = $state<'donut' | 'latency'>('donut');
  let logFilter = $state<'all' | 'ok' | 'errors'>('all');

  let pendingMetrics = $state<ApiMetricsBundle | null>(null);

  $effect(() => {
    activeTab = initialTab;
  });

  $effect(() => {
    if (!syncing && pendingMetrics) {
      metrics = pendingMetrics;
      pendingMetrics = null;
    }
  });

  onMount(() => {
    return subscribeApiMetrics((next) => {
      if (syncing) {
        pendingMetrics = next;
      } else {
        metrics = next;
      }
    });
  });

  const totalSeriesPoints = $derived(
    packages.reduce((acc, p) => acc + p.dailySeries.length, 0)
  );
  const totalReleases = $derived(
    packages.reduce((acc, p) => acc + p.releases.length, 0)
  );

  const todayDate = new Date().toISOString().slice(0, 10);
  const todayHits = $derived(
    metrics.dailyBuckets.find((b) => b.date === todayDate)?.total ?? 0
  );

  const successRate = $derived(
    metrics.totalHits > 0
      ? Math.round((metrics.totalOk / metrics.totalHits) * 100)
      : 100
  );

  const providerList = $derived.by(() => {
    return Object.values(metrics.providerStats).sort((a, b) => b.hits - a.hits);
  });

  const avgLatencyMs = $derived.by(() => {
    if (providerList.length === 0) return 0;
    const totalMs = providerList.reduce((acc, p) => acc + p.totalMs, 0);
    const totalHits = providerList.reduce((acc, p) => acc + p.hits, 0);
    return totalHits > 0 ? Math.round(totalMs / totalHits) : 0;
  });

  const transportTotals = $derived.by(() => {
    let direct = 0;
    let localProxy = 0;
    let corsRelay = 0;
    for (const b of metrics.dailyBuckets) {
      direct += b.byTransport?.direct ?? 0;
      localProxy += b.byTransport?.['local-proxy'] ?? 0;
      corsRelay += b.byTransport?.['cors-relay'] ?? 0;
    }
    return { direct, localProxy, corsRelay };
  });

  const filteredLogs = $derived.by(() => {
    if (logFilter === 'ok') return metrics.recentLogs.filter((l) => l.ok);
    if (logFilter === 'errors') return metrics.recentLogs.filter((l) => !l.ok);
    return metrics.recentLogs;
  });

  const PROVIDER_PALETTE = [
    '#2563eb',
    '#0d9488',
    '#d97706',
    '#7c3aed',
    '#e11d48',
    '#0891b2',
    '#ea580c',
    '#4f46e5',
    '#16a34a',
    '#64748b',
  ];

  let hitsChartEl = $state<HTMLDivElement | null>(null);
  let breakdownChartEl = $state<HTMLDivElement | null>(null);

  function buildHitsChartOptions(): ApexOptions {
    const buckets = metrics.dailyBuckets.slice(-14);
    const topProviders = providerList.slice(0, 6).map((p) => p.provider);

    if (buckets.length <= 1 && providerList.length > 0) {
      // Single-day / fresh session: chart hits by provider (OK vs Errors)
      const cats = providerList.slice(0, 10).map((p) => p.provider);
      return {
        chart: {
          type: 'bar',
          stacked: hitsChartType === 'stackedBar',
          height: 260,
          background: 'transparent',
          fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
          toolbar: { show: false },
          animations: { enabled: true, speed: 180 },
        },
        theme: { mode: dark ? 'dark' : 'light' },
        colors: ['#2563eb', '#e11d48'],
        series: [
          { name: '2xx OK', data: providerList.slice(0, 10).map((p) => p.ok) },
          { name: 'Errors', data: providerList.slice(0, 10).map((p) => p.errors) },
        ],
        plotOptions: {
          bar: { borderRadius: 3, columnWidth: '52%' },
        },
        dataLabels: { enabled: false },
        grid: { borderColor: dark ? '#1e293b' : '#f1f5f9' },
        xaxis: {
          categories: cats,
          axisBorder: { show: false },
          axisTicks: { show: false },
          labels: {
            style: {
              colors: dark ? '#94a3b8' : '#475569',
              fontSize: '10px',
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
            },
          },
        },
        yaxis: {
          min: 0,
          labels: {
            style: {
              colors: dark ? '#64748b' : '#94a3b8',
              fontSize: '10px',
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
            },
            formatter: (v: number) => String(Math.round(v)),
          },
        },
        legend: {
          position: 'bottom',
          fontSize: '11px',
          labels: { colors: dark ? '#94a3b8' : '#475569' },
        },
        tooltip: {
          theme: dark ? 'dark' : 'light',
          y: { formatter: (v: number) => `${v} hits` },
        },
      };
    }

    const categories = buckets.map((b) => b.date.slice(5));
    const series = topProviders.map((prov) => ({
      name: prov,
      data: buckets.map((b) => b.byProvider[prov] ?? 0),
    }));

    return {
      chart: {
        type: 'bar',
        stacked: hitsChartType === 'stackedBar',
        height: 260,
        background: 'transparent',
        fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        toolbar: { show: false },
        animations: { enabled: true, speed: 180 },
      },
      theme: { mode: dark ? 'dark' : 'light' },
      colors: PROVIDER_PALETTE,
      series,
      plotOptions: {
        bar: { borderRadius: hitsChartType === 'stackedBar' ? 2 : 3, columnWidth: '56%' },
      },
      dataLabels: { enabled: false },
      grid: { borderColor: dark ? '#1e293b' : '#f1f5f9' },
      xaxis: {
        categories,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
        },
      },
      yaxis: {
        min: 0,
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          formatter: (v: number) => String(Math.round(v)),
        },
      },
      legend: {
        position: 'bottom',
        fontSize: '11px',
        labels: { colors: dark ? '#94a3b8' : '#475569' },
      },
      tooltip: {
        shared: true,
        intersect: false,
        theme: dark ? 'dark' : 'light',
        y: { formatter: (v: number) => `${v} requests` },
      },
    };
  }

  function buildBreakdownChartOptions(): ApexOptions {
    if (breakdownChartType === 'latency') {
      const top = providerList.slice(0, 8);
      return {
        chart: {
          type: 'bar',
          height: 260,
          background: 'transparent',
          fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
          toolbar: { show: false },
          animations: { enabled: true, speed: 180 },
        },
        theme: { mode: dark ? 'dark' : 'light' },
        colors: ['#0d9488'],
        plotOptions: {
          bar: { horizontal: true, borderRadius: 3, barHeight: '58%' },
        },
        dataLabels: { enabled: false },
        series: [
          {
            name: 'Avg Latency (ms)',
            data: top.map((p) => (p.hits > 0 ? Math.round(p.totalMs / p.hits) : 0)),
          },
        ],
        grid: { borderColor: dark ? '#1e293b' : '#f1f5f9' },
        xaxis: {
          categories: top.map((p) => p.provider),
          labels: {
            style: {
              colors: dark ? '#64748b' : '#94a3b8',
              fontSize: '10px',
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
            },
            formatter: (v: string) => `${v}ms`,
          },
        },
        yaxis: {
          labels: {
            style: {
              colors: dark ? '#cbd5e1' : '#334155',
              fontSize: '11px',
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
            },
          },
        },
        tooltip: {
          theme: dark ? 'dark' : 'light',
          y: { formatter: (v: number) => `${v} ms avg` },
        },
      };
    }

    const totalT = transportTotals.direct + transportTotals.localProxy + transportTotals.corsRelay;
    return {
      chart: {
        type: 'donut',
        height: 260,
        background: 'transparent',
        fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        animations: { enabled: true, speed: 180 },
      },
      theme: { mode: dark ? 'dark' : 'light' },
      colors: ['#2563eb', '#0d9488', '#d97706'],
      labels: ['Direct CORS', 'Local /api/proxy', 'Public CORS Relay'],
      series:
        totalT > 0
          ? [transportTotals.direct, transportTotals.localProxy, transportTotals.corsRelay]
          : [1, 0, 0],
      stroke: { colors: [dark ? '#0f172a' : '#ffffff'], width: 2 },
      dataLabels: { enabled: false },
      legend: {
        position: 'bottom',
        fontSize: '11px',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        labels: { colors: dark ? '#cbd5e1' : '#334155' },
      },
      tooltip: {
        theme: dark ? 'dark' : 'light',
        y: { formatter: (v: number) => `${v} requests` },
      },
    };
  }

  $effect(() => {
    const el = hitsChartEl;
    const tab = activeTab;
    const m = metrics;
    const isDark = dark;
    const kind = hitsChartType;
    void isDark;
    void kind;

    if (tab !== 'telemetry' || !el || m.totalHits === 0) return;

    const instance = new ApexCharts(el, buildHitsChartOptions());
    Promise.resolve(instance.render()).catch(() => {});
    return () => {
      try {
        instance.destroy();
      } catch {
        // ignore
      }
    };
  });

  $effect(() => {
    const el = breakdownChartEl;
    const tab = activeTab;
    const m = metrics;
    const isDark = dark;
    const kind = breakdownChartType;
    void isDark;
    void kind;

    if (tab !== 'telemetry' || !el || m.totalHits === 0) return;

    const instance = new ApexCharts(el, buildBreakdownChartOptions());
    Promise.resolve(instance.render()).catch(() => {});
    return () => {
      try {
        instance.destroy();
      } catch {
        // ignore
      }
    };
  });
</script>

<div class="space-y-6">
  <!-- Sub-navigation Tabs: Site API Stats vs Docs & GitLab Pages -->
  <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
    <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
      <button
        type="button"
        onclick={() => (activeTab = 'telemetry')}
        class="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer {activeTab === 'telemetry'
          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
      >
        <Activity class="h-3.5 w-3.5" />
        API Fetch Telemetry
      </button>
      <button
        type="button"
        onclick={() => (activeTab = 'docs')}
        class="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer {activeTab === 'docs'
          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
      >
        <BookOpen class="h-3.5 w-3.5" />
        Exports & Badges
      </button>
    </div>

    <div class="flex flex-wrap items-center gap-2 text-xs">
      <span class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
        {#if isOnline}
          <Globe class="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Connected</span>
        {:else}
          <WifiOff class="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          <span>Offline Cache</span>
        {/if}
      </span>

      <span class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700 tabular-nums dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
        <Database class="h-3.5 w-3.5 text-slate-400" />
        {(storageBackend?.driver ?? 'indexeddb').toUpperCase()} · {storageBreakdown?.usedKb ?? storageKb} KB · {packages.length} pkgs
      </span>
    </div>
  </div>

  {#if activeTab === 'docs'}
    <GitLabOfflineView
      {packages}
      {settings}
      {isOnline}
      {storageKb}
      {storageBreakdown}
      {storageBackend}
      {onUpdateSettings}
      {onImportPackages}
      {onResetDefaultSnapshot}
    />
  {:else}
    <!-- 4-Column API & Store Telemetry KPI Strip -->
    <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <div use:inView={{ delay: 0 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Total Site API Hits</span>
          <Globe class="h-3.5 w-3.5 text-slate-400" />
        </div>
        <div class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
          {formatCompact(metrics.totalHits)}
        </div>
        <div class="mt-1 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
          {todayHits} today · {successRate}% 2xx OK
        </div>
      </div>

      <div use:inView={{ delay: 45 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Fetch Transport Split</span>
          <Server class="h-3.5 w-3.5 text-slate-400" />
        </div>
        <div class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
          {transportTotals.direct} / {transportTotals.localProxy}
        </div>
        <div class="mt-1 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
          Direct CORS · Local Proxy{transportTotals.corsRelay > 0 ? ` · ${transportTotals.corsRelay} Relay` : ''}
        </div>
      </div>

      <div use:inView={{ delay: 90 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Mean Fetch Latency</span>
          <Clock class="h-3.5 w-3.5 text-slate-400" />
        </div>
        <div class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
          {avgLatencyMs > 0 ? `${avgLatencyMs} ms` : '—'}
        </div>
        <div class="mt-1 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
          Across {providerList.length} {providerList.length === 1 ? 'registry' : 'registries'}
        </div>
      </div>

      <div use:inView={{ delay: 135 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span class="truncate" title={storageBackend?.label ?? 'Browser IndexedDB'}>
            {storageBackend?.mode === 'server' ? storageBackend.label : 'IndexedDB Cache Store'}
          </span>
          <Database class="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </div>
        <div class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
          {storageBreakdown?.usedKb ?? storageKb} KB
        </div>
        <div class="mt-1 truncate font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400" title="{totalSeriesPoints} hot pts · {storageBreakdown?.archivedDailyRows ?? 0} cold daily pts · {totalReleases} releases">
          Hot {storageBreakdown?.hotKb ?? storageKb} KB (365d) · Cold {storageBreakdown?.coldKb ?? 0} KB ({formatCompact(storageBreakdown?.archivedDailyRows ?? 0)}d / {storageBreakdown?.archivedMonthlyRows ?? 0}m)
        </div>
      </div>
    </div>

    <!-- Visualizations Row -->
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-5">
      <section class="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              API Hits by Registry Provider
            </h2>
            <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Live breakdown of how Omniver queries upstream package registries & advisories
            </p>
          </div>
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onclick={() => (hitsChartType = 'stackedBar')}
              class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer {hitsChartType === 'stackedBar'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              <Layers class="h-3 w-3" /> Stacked
            </button>
            <button
              type="button"
              onclick={() => (hitsChartType = 'bar')}
              class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer {hitsChartType === 'bar'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              <BarChart3 class="h-3 w-3" /> Grouped
            </button>
          </div>
        </div>

        {#if metrics.totalHits === 0}
          <div class="flex h-60 flex-col items-center justify-center gap-3 text-center text-xs text-slate-500 dark:text-slate-400">
            <p>No live registry requests recorded yet in this browser session.</p>
            {#if onSyncAll && isOnline}
              <button
                type="button"
                onclick={onSyncAll}
                class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer"
              >
                <RefreshCw class="h-3.5 w-3.5" /> Run Live Sync to Capture Metrics
              </button>
            {/if}
          </div>
        {:else}
          <div class="mt-3 w-full" style="min-height: 260px" bind:this={hitsChartEl}></div>
        {/if}
      </section>

      <section class="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {breakdownChartType === 'donut' ? 'Fetch Transport Mix' : 'Provider Latency'}
            </h2>
            <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {breakdownChartType === 'donut'
                ? 'Direct browser CORS vs /api/proxy vs relay'
                : 'Average round-trip response time (ms)'}
            </p>
          </div>

          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onclick={() => (breakdownChartType = 'donut')}
              class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer {breakdownChartType === 'donut'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              <PieChart class="h-3 w-3" /> Transport
            </button>
            <button
              type="button"
              onclick={() => (breakdownChartType = 'latency')}
              class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer {breakdownChartType === 'latency'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              <Clock class="h-3 w-3" /> Latency
            </button>
          </div>
        </div>

        {#if metrics.totalHits === 0}
          <div class="flex h-60 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
            Waiting for first API fetch...
          </div>
        {:else}
          <div class="mt-3 w-full" style="min-height: 260px" bind:this={breakdownChartEl}></div>
        {/if}
      </section>
    </div>

    <!-- Provider Summary & Recent API Hit Log -->
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-5">
      <section class="rounded-lg border border-slate-200 bg-white lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
        <div class="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Provider Breakdown
          </h3>
        </div>
        {#if providerList.length === 0}
          <div class="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No API providers queried yet.
          </div>
        {:else}
          <div class="smooth-scroll max-h-80 overflow-y-auto">
            <table class="w-full border-collapse text-left text-xs">
              <thead>
                <tr class="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th class="py-2 pr-2 pl-5 font-medium">Provider</th>
                  <th class="px-2 py-2 text-right font-medium">Hits</th>
                  <th class="px-2 py-2 text-right font-medium">OK</th>
                  <th class="py-2 pr-5 pl-2 text-right font-medium">Avg ms</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80">
                {#each providerList as p (p.provider)}
                  <tr>
                    <td class="py-2 pr-2 pl-5 font-medium text-slate-900 dark:text-slate-100">{p.provider}</td>
                    <td class="px-2 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{p.hits}</td>
                    <td class="px-2 py-2 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {p.hits > 0 ? Math.round((p.ok / p.hits) * 100) : 100}%
                    </td>
                    <td class="py-2 pr-5 pl-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {p.hits > 0 ? Math.round(p.totalMs / p.hits) : 0}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>

      <section class="rounded-lg border border-slate-200 bg-white lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Fetch Log ({filteredLogs.length})
          </h3>
          <div class="flex items-center gap-2">
            <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              {#each ['all', 'ok', 'errors'] as f}
                <button
                  type="button"
                  onclick={() => (logFilter = f as 'all' | 'ok' | 'errors')}
                  class="rounded px-2 py-0.5 text-[11px] font-medium capitalize cursor-pointer {logFilter === f
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'}"
                >
                  {f}
                </button>
              {/each}
            </div>
            {#if metrics.totalHits > 0}
              <button
                type="button"
                onclick={clearApiMetrics}
                class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Trash2 class="h-3 w-3" /> Clear
              </button>
            {/if}
          </div>
        </div>

        {#if filteredLogs.length === 0}
          <div class="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No matching API fetch events logged.
          </div>
        {:else}
          <div class="smooth-scroll max-h-80 overflow-auto">
            <table class="w-full border-collapse text-left text-xs">
              <thead>
                <tr class="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th class="py-2 pr-2 pl-5 font-medium whitespace-nowrap">Provider</th>
                  <th class="px-2 py-2 font-medium whitespace-nowrap">Transport</th>
                  <th class="px-2 py-2 font-medium whitespace-nowrap">Endpoint</th>
                  <th class="px-2 py-2 text-right font-medium whitespace-nowrap">Status</th>
                  <th class="px-2 py-2 text-right font-medium whitespace-nowrap">Latency</th>
                  <th class="py-2 pr-5 pl-2 text-right font-medium whitespace-nowrap">When</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80">
                {#each filteredLogs.slice(0, 80) as item (item.id)}
                  <tr>
                    <td class="py-2 pr-2 pl-5 font-medium whitespace-nowrap text-slate-900 dark:text-slate-100">
                      {item.provider}
                    </td>
                    <td class="px-2 py-2 font-mono text-[11px] whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {item.transport === 'local-proxy' ? '/api/proxy' : item.transport === 'cors-relay' ? 'relay' : 'direct'}
                    </td>
                    <td class="max-w-xs truncate px-2 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400" title="{item.host}{item.path}">
                      {item.method} {item.path}
                    </td>
                    <td class="px-2 py-2 text-right font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap {item.ok
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'}">
                      {item.status || 'ERR'}
                    </td>
                    <td class="px-2 py-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {item.durationMs}ms
                    </td>
                    <td class="py-2 pr-5 pl-2 text-right font-mono text-[11px] whitespace-nowrap text-slate-400 dark:text-slate-500">
                      {formatRelativeDate(item.timestamp)}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>
