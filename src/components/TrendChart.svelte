<script lang="ts">
  import ApexCharts, { type ApexOptions } from 'apexcharts';
  import { AreaChart, BarChart3, Layers, TrendingUp } from 'lucide-svelte';
  import type { ChartKind, DailyMetricPoint, Ecosystem, RegistryChannel } from '../lib/types';
  import {
    downsampleDailySeries,
    ecosystemLabel,
    ecosystemTelemetryMode,
    formatCompact,
    formatNumber,
    primaryChannelForEcosystem,
  } from '../lib/utils';

  type TrendWindow = 7 | 30 | 90 | 180 | 365 | 730 | 1825 | 'all';

  interface Props {
    series: DailyMetricPoint[];
    title?: string;
    subtitle?: string;
    ecosystem?: Ecosystem | 'all';
    activeChannel?: RegistryChannel | 'all';
    height?: number;
    dark?: boolean;
    defaultChartType?: ChartKind;
    onLoadArchiveSeries?: (windowDays: number | 'all') => Promise<DailyMetricPoint[]>;
  }

  let {
    series,
    title = 'Downloads & CDN Hits Trend',
    subtitle = 'Aggregated daily volume across active registries',
    ecosystem = 'all',
    activeChannel = 'all',
    height = 280,
    dark = false,
    defaultChartType = 'area',
    onLoadArchiveSeries,
  }: Props = $props();

  let windowDays = $state<TrendWindow>(30);
  let chartType = $state<ChartKind>('area');
  let archiveSeries = $state<DailyMetricPoint[] | null>(null);
  let loadingArchive = $state(false);
  let archiveSeq = 0;

  $effect(() => {
    chartType = defaultChartType;
  });

  const isMultiYearWindow = $derived(windowDays === 'all' || windowDays > 365);

  $effect(() => {
    const win = windowDays;
    const loader = onLoadArchiveSeries;
    const baseLen = series.length;
    const baseLast = series[baseLen - 1]?.date ?? '';
    void baseLast;

    if (!(win === 'all' || win > 365) || !loader) {
      archiveSeries = null;
      loadingArchive = false;
      return;
    }

    const reqId = ++archiveSeq;
    loadingArchive = true;
    loader(win)
      .then((rows) => {
        if (reqId !== archiveSeq) return;
        archiveSeries = rows;
      })
      .catch(() => {
        if (reqId !== archiveSeq) return;
        archiveSeries = null;
      })
      .finally(() => {
        if (reqId === archiveSeq) loadingArchive = false;
      });
  });

  let visibleChannels = $state<Record<RegistryChannel, boolean>>({
    npm: true,
    jsdelivr: true,
    jsr: true,
    umd: true,
    rubygems: true,
    pypi: true,
    cargo: true,
    composer: true,
    nuget: true,
    choco: true,
    psgallery: true,
  });

  const channelMeta: Array<{ key: RegistryChannel; label: string; color: string }> = [
    { key: 'npm', label: 'npm', color: '#2563eb' },
    { key: 'jsdelivr', label: 'jsDelivr', color: '#0d9488' },
    { key: 'jsr', label: 'JSR', color: '#d97706' },
    { key: 'umd', label: 'UMD', color: '#64748b' },
    { key: 'rubygems', label: 'RubyGems', color: '#e11d48' },
    { key: 'pypi', label: 'PyPI', color: '#7c3aed' },
    { key: 'cargo', label: 'Cargo', color: '#ea580c' },
    { key: 'composer', label: 'Composer', color: '#0284c7' },
    { key: 'nuget', label: 'NuGet', color: '#4f46e5' },
    { key: 'choco', label: 'Chocolatey', color: '#b45309' },
    { key: 'psgallery', label: 'PSGallery', color: '#0891b2' },
  ];

  const chartTypeOptions: Array<{ id: ChartKind; label: string; icon: typeof AreaChart }> = [
    { id: 'area', label: 'Area', icon: AreaChart },
    { id: 'line', label: 'Line', icon: TrendingUp },
    { id: 'bar', label: 'Columns', icon: BarChart3 },
    { id: 'stackedBar', label: 'Stacked', icon: Layers },
  ];

  const windowOptions: Array<{ value: TrendWindow; label: string }> = [
    { value: 7, label: '7d' },
    { value: 30, label: '30d' },
    { value: 90, label: '90d' },
    { value: 180, label: '180d' },
    { value: 365, label: '1y' },
    { value: 730, label: '2y' },
    { value: 1825, label: '5y' },
    { value: 'all', label: 'All' },
  ];

  const rawWindowed = $derived.by(() => {
    const src = isMultiYearWindow && archiveSeries !== null ? archiveSeries : series;
    const sorted = [...src]
      .filter((pt) => Boolean(pt.date))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length === 0 || windowDays === 'all') return sorted;

    const latestDate = sorted[sorted.length - 1].date;
    const latestMs = Date.parse(`${latestDate}T00:00:00Z`);
    if (!Number.isFinite(latestMs)) return sorted.slice(-windowDays);
    const cutoffStr = new Date(latestMs - (windowDays - 1) * 86400000).toISOString().slice(0, 10);
    return sorted.filter((pt) => pt.date >= cutoffStr);
  });

  const isDownsampled = $derived(rawWindowed.length > 380);
  const sliced = $derived(downsampleDailySeries(rawWindowed, 380));

  const presentChannels = $derived.by(() => {
    if (activeChannel !== 'all') {
      return channelMeta.filter((c) => c.key === activeChannel);
    }
    const withData = channelMeta.filter((c) =>
      sliced.some((pt) => (pt[c.key] ?? 0) > 0)
    );
    if (withData.length > 0) return withData;
    if (ecosystem !== 'all' && ecosystem !== 'javascript') {
      const prim = primaryChannelForEcosystem(ecosystem);
      return channelMeta.filter((c) => c.key === prim);
    }
    return channelMeta.slice(0, 4);
  });

  const activeSeriesList = $derived.by(() => {
    return presentChannels.filter((c) =>
      activeChannel !== 'all' ? c.key === activeChannel : visibleChannels[c.key]
    );
  });

  const isCumulativeEmpty = $derived(
    ecosystem !== 'all' &&
      ecosystemTelemetryMode(ecosystem) === 'cumulative' &&
      !sliced.some((pt) => activeSeriesList.some((ch) => (pt[ch.key] ?? 0) > 0))
  );

  function toggleChannel(key: RegistryChannel) {
    const enabledCount = presentChannels.filter((c) => visibleChannels[c.key]).length;
    if (visibleChannels[key] && enabledCount <= 1) return;
    visibleChannels = { ...visibleChannels, [key]: !visibleChannels[key] };
  }

  let chartContainer = $state<HTMLDivElement | null>(null);

  function buildOptions(): ApexOptions {
    const categories = sliced.map((pt) => pt.date);
    const seriesData = activeSeriesList.map((ch) => ({
      name: ch.label,
      data: sliced.map((pt) => pt[ch.key] ?? 0),
    }));
    const colors = activeSeriesList.map((ch) => ch.color);
    const isBar = chartType === 'bar' || chartType === 'stackedBar';
    const isStacked = chartType === 'stackedBar';
    const apexType: 'area' | 'line' | 'bar' = isBar ? 'bar' : chartType;
    const multiYearSpan = rawWindowed.length > 380;

    return {
      chart: {
        type: apexType,
        stacked: isStacked,
        height,
        background: 'transparent',
        fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        toolbar: { show: false },
        zoom: { enabled: false },
        animations: {
          enabled: true,
          speed: 180,
          dynamicAnimation: { enabled: false },
        },
      },
      theme: {
        mode: dark ? 'dark' : 'light',
      },
      colors,
      series: seriesData,
      dataLabels: { enabled: false },
      plotOptions: isBar
        ? {
            bar: {
              borderRadius: isStacked ? 2 : 3,
              columnWidth: sliced.length <= 10 ? '48%' : '68%',
            },
          }
        : undefined,
      stroke: isBar
        ? { width: 0 }
        : {
            curve: 'smooth',
            width: chartType === 'line' ? 2.25 : 2,
          },
      markers: isBar
        ? { size: 0 }
        : {
            size: sliced.length <= 4 ? 4 : 0,
            hover: { size: 5 },
          },
      fill:
        chartType === 'area'
          ? {
              type: 'gradient',
              gradient: {
                shadeIntensity: 1,
                opacityFrom: dark ? 0.24 : 0.16,
                opacityTo: 0.01,
                stops: [0, 95, 100],
              },
            }
          : {
              type: 'solid',
              opacity: isBar ? 0.92 : 1,
            },
      grid: {
        borderColor: dark ? '#1e293b' : '#f1f5f9',
        strokeDashArray: 0,
        padding: { left: 6, right: 6, top: 4, bottom: 0 },
      },
      legend: { show: false },
      xaxis: {
        categories,
        tickAmount: sliced.length <= 8 ? Math.max(1, sliced.length - 1) : 6,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          formatter: (val: string) => {
            if (!val || val.length < 10) return val || '';
            return multiYearSpan ? val.slice(0, 7) : val.slice(5);
          },
        },
        tooltip: { enabled: false },
      },
      yaxis: {
        min: 0,
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          formatter: (val: number) => formatCompact(val),
        },
      },
      tooltip: {
        shared: true,
        intersect: false,
        theme: dark ? 'dark' : 'light',
        style: {
          fontSize: '11px',
          fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        },
        y: {
          formatter: (val: number) => formatNumber(val),
        },
      },
    };
  }

  $effect(() => {
    const el = chartContainer;
    const pts = sliced;
    const active = activeSeriesList;
    const isDark = dark;
    const chartH = height;
    const kind = chartType;
    const isLoading = loadingArchive;
    void isDark;
    void chartH;
    void kind;

    if (isLoading || !el || pts.length === 0 || active.length === 0 || isCumulativeEmpty) {
      return;
    }

    const instance = new ApexCharts(el, buildOptions());
    Promise.resolve(instance.render()).catch(() => {});

    return () => {
      try {
        instance.destroy();
      } catch {
        // Ignore teardown race during fast switches
      }
    };
  });
</script>

<section class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
  <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
    <div>
      <div class="flex flex-wrap items-baseline gap-2">
        <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
        {#if isDownsampled}
          <span class="font-mono text-[10px] text-slate-400 tabular-nums dark:text-slate-500">
            Bucketed across {formatNumber(rawWindowed.length)}d
          </span>
        {/if}
      </div>
      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      {#if activeChannel === 'all'}
        <div class="flex flex-wrap items-center gap-1" role="group" aria-label="Toggle channels">
          {#each presentChannels as ch}
            <button
              type="button"
              onclick={() => toggleChannel(ch.key)}
              class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {visibleChannels[ch.key]
                ? 'border-slate-300 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                : 'border-transparent bg-transparent text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300'}"
            >
              <span
                class="h-2 w-2 rounded-xs shrink-0"
                style="background-color: {visibleChannels[ch.key] ? ch.color : 'currentColor'}"
              ></span>
              {ch.label}
            </button>
          {/each}
        </div>
      {/if}

      <!-- Compatible Chart Type Selector -->
      <div
        class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950"
        role="group"
        aria-label="Chart type"
      >
        {#each chartTypeOptions as opt}
          {@const Icon = opt.icon}
          <button
            type="button"
            onclick={() => (chartType = opt.id)}
            title="{opt.label} chart"
            aria-label="{opt.label} chart"
            aria-pressed={chartType === opt.id}
            class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {chartType === opt.id
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
          >
            <Icon class="h-3.5 w-3.5" />
            <span class="hidden md:inline">{opt.label}</span>
          </button>
        {/each}
      </div>

      <!-- Time Window Selector -->
      <div class="flex flex-wrap items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
        {#each windowOptions as opt}
          <button
            type="button"
            onclick={() => (windowDays = opt.value)}
            class="rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {windowDays === opt.value
              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
          >
            {opt.label}
          </button>
        {/each}
      </div>
    </div>
  </div>

  {#if loadingArchive}
    <div
      class="mt-3 flex flex-col justify-end gap-2 rounded-md border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
      style="height: {height}px"
      aria-busy="true"
    >
      <div class="flex h-full items-end gap-2">
        {#each Array.from({ length: 16 }) as _, i}
          <div
            class="flex-1 animate-pulse rounded-xs bg-slate-200 dark:bg-slate-800"
            style="height: {24 + ((i * 19) % 62)}%"
          ></div>
        {/each}
      </div>
      <div class="text-center font-mono text-[11px] text-slate-400 dark:text-slate-500">
        Loading cold archive from IndexedDB...
      </div>
    </div>
  {:else if sliced.length === 0}
    <div class="flex h-52 items-center justify-center text-center text-sm text-slate-500 dark:text-slate-400">
      No time-series points recorded yet. Sync live or log a snapshot.
    </div>
  {:else if isCumulativeEmpty && ecosystem !== 'all'}
    <div class="flex h-52 items-center justify-center px-4 text-center text-xs text-slate-500 dark:text-slate-400">
      {ecosystemLabel(ecosystem)} publishes cumulative lifetime and per-version download counts rather than a daily time-series API.
    </div>
  {:else}
    <div class="mt-3 w-full" style="min-height: {height}px" bind:this={chartContainer}></div>
  {/if}
</section>
