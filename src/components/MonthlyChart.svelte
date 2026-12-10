<script lang="ts">
  import ApexCharts, { type ApexOptions } from 'apexcharts';
  import { AreaChart, BarChart3, Layers, TrendingUp } from 'lucide-svelte';
  import type { ChartKind, DailyMetricPoint, Ecosystem, RegistryChannel } from '../lib/types';
  import {
    buildMonthlySeries,
    ecosystemLabel,
    ecosystemTelemetryMode,
    formatCompact,
    formatNumber,
    formatSignedPct,
    primaryChannelForEcosystem,
    trendColor,
  } from '../lib/utils';

  type MonthSpan = 6 | 12 | 24 | 60 | 'all';

  interface Props {
    series: DailyMetricPoint[];
    title?: string;
    subtitle?: string;
    ecosystem?: Ecosystem | 'all';
    activeChannel?: RegistryChannel | 'all';
    height?: number;
    dark?: boolean;
    onLoadArchiveMonthly?: (maxMonths: number | 'all') => Promise<DailyMetricPoint[]>;
  }

  let {
    series,
    title = 'Month-on-Month Volume',
    subtitle = 'Calendar month totals and month-over-month momentum across registries',
    ecosystem = 'all',
    activeChannel = 'all',
    height = 260,
    dark = false,
    onLoadArchiveMonthly,
  }: Props = $props();

  let chartType = $state<ChartKind>('stackedBar');
  let maxMonths = $state<MonthSpan>(12);
  let archiveSource = $state<DailyMetricPoint[] | null>(null);
  let loadingArchive = $state(false);
  let archiveSeq = 0;

  const isMultiYearSpan = $derived(maxMonths === 'all' || maxMonths > 12);

  $effect(() => {
    const span = maxMonths;
    const loader = onLoadArchiveMonthly;
    const baseLen = series.length;
    const baseLast = series[baseLen - 1]?.date ?? '';
    void baseLast;

    if (!(span === 'all' || span > 12) || !loader) {
      archiveSource = null;
      loadingArchive = false;
      return;
    }

    const reqId = ++archiveSeq;
    loadingArchive = true;
    loader(span)
      .then((rows) => {
        if (reqId !== archiveSeq) return;
        archiveSource = rows;
      })
      .catch(() => {
        if (reqId !== archiveSeq) return;
        archiveSource = null;
      })
      .finally(() => {
        if (reqId === archiveSeq) loadingArchive = false;
      });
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

  const chartTypeOptions: Array<{ id: ChartKind; label: string; icon: typeof BarChart3 }> = [
    { id: 'stackedBar', label: 'Stacked', icon: Layers },
    { id: 'bar', label: 'Grouped', icon: BarChart3 },
    { id: 'line', label: 'Line', icon: TrendingUp },
    { id: 'area', label: 'Area', icon: AreaChart },
  ];

  const monthOptions: Array<{ value: MonthSpan; label: string }> = [
    { value: 6, label: '6m' },
    { value: 12, label: '12m' },
    { value: 24, label: '2y' },
    { value: 60, label: '5y' },
    { value: 'all', label: 'All' },
  ];

  const allMonths = $derived(
    buildMonthlySeries(
      isMultiYearSpan && archiveSource !== null ? archiveSource : series,
      activeChannel
    )
  );
  const months = $derived(maxMonths === 'all' ? allMonths : allMonths.slice(-maxMonths));

  const presentChannels = $derived.by(() => {
    if (activeChannel !== 'all') {
      return channelMeta.filter((c) => c.key === activeChannel);
    }
    const withData = channelMeta.filter((c) =>
      months.some((pt) => (pt[c.key] ?? 0) > 0)
    );
    if (withData.length > 0) return withData;
    if (ecosystem !== 'all' && ecosystem !== 'javascript') {
      const prim = primaryChannelForEcosystem(ecosystem);
      return channelMeta.filter((c) => c.key === prim);
    }
    return channelMeta.slice(0, 4);
  });

  const isCumulativeEmpty = $derived(
    ecosystem !== 'all' &&
      ecosystemTelemetryMode(ecosystem) === 'cumulative' &&
      !months.some((m) => m.total > 0)
  );

  const latestMonth = $derived(months.length > 0 ? months[months.length - 1] : null);
  const previousMonth = $derived(months.length > 1 ? months[months.length - 2] : null);

  let chartContainer = $state<HTMLDivElement | null>(null);

  function buildOptions(): ApexOptions {
    const categories = months.map((m) => (months.length > 18 ? m.month : m.label));
    const seriesData = presentChannels.map((ch) => ({
      name: ch.label,
      data: months.map((m) => m[ch.key] ?? 0),
    }));
    const colors = presentChannels.map((ch) => ch.color);
    const kind = chartType;
    const isBar = kind === 'bar' || kind === 'stackedBar';
    const isStacked = kind === 'stackedBar';
    const apexType: 'area' | 'line' | 'bar' = kind === 'stackedBar' ? 'bar' : kind;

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
              borderRadius: isStacked ? 3 : 4,
              columnWidth: months.length <= 4 ? '40%' : months.length > 24 ? '76%' : '58%',
            },
          }
        : undefined,
      stroke: isBar
        ? { width: 0 }
        : {
            curve: 'smooth',
            width: 2.25,
          },
      markers: isBar
        ? { size: 0 }
        : {
            size: months.length <= 6 ? 4 : months.length <= 18 ? 3 : 0,
            hover: { size: 5 },
          },
      fill:
        chartType === 'area'
          ? {
              type: 'gradient',
              gradient: {
                shadeIntensity: 1,
                opacityFrom: dark ? 0.24 : 0.16,
                opacityTo: 0.02,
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
      legend: {
        show: presentChannels.length > 1,
        position: 'bottom',
        fontSize: '11px',
        fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        labels: { colors: dark ? '#94a3b8' : '#475569' },
      },
      xaxis: {
        categories,
        tickAmount: months.length > 18 ? 10 : undefined,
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
        x: {
          formatter: (_val: number, opts?: { dataPointIndex?: number }) => {
            const idx = opts?.dataPointIndex ?? -1;
            const m = idx >= 0 ? months[idx] : null;
            if (!m) return String(_val);
            const delta = m.momPct !== null ? ` (${formatSignedPct(m.momPct)} MoM)` : '';
            return `${m.label} — ${formatCompact(m.total)}${delta}`;
          },
        },
        y: {
          formatter: (val: number) => formatNumber(val),
        },
      },
    };
  }

  $effect(() => {
    const el = chartContainer;
    const m = months;
    const ch = presentChannels;
    const isDark = dark;
    const chartH = height;
    const kind = chartType;
    const isLoading = loadingArchive;
    void isDark;
    void chartH;
    void kind;

    if (isLoading || !el || m.length === 0 || ch.length === 0 || isCumulativeEmpty) {
      return;
    }

    const instance = new ApexCharts(el, buildOptions());
    Promise.resolve(instance.render()).catch(() => {});

    return () => {
      try {
        instance.destroy();
      } catch {
        // Ignore teardown race
      }
    };
  });
</script>

<section class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
  <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
    <div>
      <div class="flex flex-wrap items-baseline gap-2.5">
        <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
        {#if latestMonth && !isCumulativeEmpty && !loadingArchive}
          <span class="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {latestMonth.label}: {formatCompact(latestMonth.total)}
            {#if latestMonth.momPct !== null}
              <span class="ml-1 font-semibold" style="color: {trendColor(latestMonth.momPct, dark)}">
                ({formatSignedPct(latestMonth.momPct)} vs {previousMonth?.label ?? 'prior'})
              </span>
            {/if}
          </span>
        {/if}
      </div>
      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <!-- Compatible Chart Type Selector -->
      <div
        class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950"
        role="group"
        aria-label="Month-on-Month chart type"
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

      <!-- Month Range Selector -->
      <div class="flex flex-wrap items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
        {#each monthOptions as opt}
          <button
            type="button"
            onclick={() => (maxMonths = opt.value)}
            class="rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {maxMonths === opt.value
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
        {#each Array.from({ length: 12 }) as _, i}
          <div
            class="flex-1 animate-pulse rounded-xs bg-slate-200 dark:bg-slate-800"
            style="height: {28 + ((i * 23) % 58)}%"
          ></div>
        {/each}
      </div>
      <div class="text-center font-mono text-[11px] text-slate-400 dark:text-slate-500">
        Querying monthly rollup archive...
      </div>
    </div>
  {:else if months.length === 0}
    <div class="flex h-52 items-center justify-center text-center text-sm text-slate-500 dark:text-slate-400">
      No monthly telemetry points yet. Sync live or add snapshots to compute Month-on-Month stats.
    </div>
  {:else if isCumulativeEmpty && ecosystem !== 'all'}
    <div class="flex h-52 items-center justify-center px-4 text-center text-xs text-slate-500 dark:text-slate-400">
      {ecosystemLabel(ecosystem)} provides cumulative download totals rather than monthly time-series history. Log periodic snapshots to build Month-on-Month bars.
    </div>
  {:else}
    <div class="mt-3 w-full" style="min-height: {height}px" bind:this={chartContainer}></div>
    {#if months.length > 1}
      <div class="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6 dark:border-slate-800">
        {#each months.slice(-6) as m (m.month)}
          <div class="flex items-baseline justify-between gap-2 text-[11px]">
            <span class="font-mono text-slate-500 dark:text-slate-400">{m.label}</span>
            <span class="font-mono font-medium text-slate-800 tabular-nums dark:text-slate-200">
              {formatCompact(m.total)}
              {#if m.momPct !== null}
                <span class="ml-1 font-semibold" style="color: {trendColor(m.momPct, dark)}">
                  {formatSignedPct(m.momPct)}
                </span>
              {/if}
            </span>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</section>
