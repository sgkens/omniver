<script lang="ts">
  import ApexCharts, { type ApexOptions } from 'apexcharts';
  import {
    AreaChart,
    BarChart3,
    Calendar,
    Layers,
    PieChart,
    Plus,
    Radar,
    TrendingUp,
  } from 'lucide-svelte';
  import {
    loadMergedPackageDailySeries,
    loadMergedPackageMonthlySource,
  } from '../lib/historyArchive';
  import type {
    ChartKind,
    CompareBreakdownKind,
    DailyMetricPoint,
    Ecosystem,
    PackageRecord,
  } from '../lib/types';
  import {
    buildMonthlySeries,
    computePackageHealth,
    packageHasVolume,
    packageHasCdn,
    computePackageStats,
    ecosystemLabel,
    formatCompact,
    formatNumber,
    formatSignedPct,
    inferEcosystem,
    pointTotal,
    trendColor,
  } from '../lib/utils';

  interface Props {
    packages: PackageRecord[];
    dark?: boolean;
    focusPackageId?: string | null;
    focusIds?: string[] | null;
    onSelectPackage: (pkg: PackageRecord) => void;
    onOpenAddModal: (ecosystem?: Ecosystem) => void;
  }

  let {
    packages,
    dark = false,
    focusPackageId = null,
    focusIds = null,
    onSelectPackage,
    onOpenAddModal,
  }: Props = $props();

  const COMPARE_PALETTE = ['#2563eb', '#0d9488', '#d97706', '#e11d48', '#7c3aed', '#0891b2'];

  type JsCompareChannel = 'npm' | 'jsdelivr' | 'jsr' | 'umd';
  const JS_CHANNELS: Array<{ key: JsCompareChannel; label: string; baseColor: string }> = [
    { key: 'npm', label: 'npm', baseColor: '#2563eb' },
    { key: 'jsdelivr', label: 'jsDelivr', baseColor: '#0d9488' },
    { key: 'jsr', label: 'JSR', baseColor: '#d97706' },
    { key: 'umd', label: 'UMD', baseColor: '#6366f1' },
  ];

  // Per-channel hue ramp: darker -> lighter shades across compared packages (up to 6)
  const CHANNEL_SHADES_LIGHT: Record<JsCompareChannel, string[]> = {
    npm: ['#1e40af', '#2563eb', '#3b82f6', '#60a5fa', '#93c5fd', '#bfdbfe'],
    jsdelivr: ['#115e59', '#0d9488', '#14b8a6', '#2dd4bf', '#5eead4', '#99f6e4'],
    jsr: ['#92400e', '#d97706', '#f59e0b', '#fbbf24', '#fcd34d', '#fde68a'],
    umd: ['#3730a3', '#4f46e5', '#6366f1', '#818cf8', '#a5b4fc', '#c7d2fe'],
  };

  const CHANNEL_SHADES_DARK: Record<JsCompareChannel, string[]> = {
    npm: ['#2563eb', '#3b82f6', '#60a5fa', '#93c5fd', '#bfdbfe', '#dbeafe'],
    jsdelivr: ['#0d9488', '#14b8a6', '#2dd4bf', '#5eead4', '#99f6e4', '#ccfbf1'],
    jsr: ['#d97706', '#f59e0b', '#fbbf24', '#fcd34d', '#fde68a', '#fef3c7'],
    umd: ['#4f46e5', '#6366f1', '#818cf8', '#a5b4fc', '#c7d2fe', '#e0e7ff'],
  };

  function channelShade(ch: JsCompareChannel, pkgIndex: number, isDark: boolean): string {
    const ramp = isDark ? CHANNEL_SHADES_DARK[ch] : CHANNEL_SHADES_LIGHT[ch];
    return ramp[pkgIndex % ramp.length];
  }

  const ecosystemGroups = $derived.by(() => {
    const map = new Map<Ecosystem, PackageRecord[]>();
    for (const pkg of packages) {
      const eco = inferEcosystem(pkg);
      const list = map.get(eco) ?? [];
      list.push(pkg);
      map.set(eco, list);
    }
    return Array.from(map.entries())
      .map(([ecosystem, list]) => ({
        ecosystem,
        label: ecosystemLabel(ecosystem),
        list: [...list].sort(
          (a, b) => computePackageStats(b, 30).total30d - computePackageStats(a, 30).total30d
        ),
      }))
      .sort((a, b) => b.list.length - a.list.length || a.label.localeCompare(b.label));
  });

  type CompareDailyWindow = 7 | 30 | 90 | 180 | 365 | 730 | 'all';
  type CompareMonthlySpan = 6 | 12 | 24 | 60 | 'all';

  let selectedEcosystem = $state<Ecosystem>('javascript');
  let selectedIds = $state<string[]>([]);
  let appliedFocusId = $state<string | null>(null);
  let appliedFocusBatch = $state<string>('');
  let granularity = $state<'daily' | 'monthly'>('daily');
  let windowDays = $state<CompareDailyWindow>(30);
  let monthlySpan = $state<CompareMonthlySpan>(12);
  let archiveSeriesByPkg = $state<Record<string, DailyMetricPoint[]>>({});
  let loadingArchive = $state(false);
  let compareArchiveSeq = 0;
  let timelineChartType = $state<ChartKind>('line');
  let timelineSplitMode = $state<'channel' | 'combined'>('channel');
  let enabledJsChannels = $state<Record<JsCompareChannel, boolean>>({
    npm: true,
    jsdelivr: true,
    jsr: true,
    umd: true,
  });
  let breakdownChartType = $state<CompareBreakdownKind>('bar');

  const compareDailyOptions: Array<{ value: CompareDailyWindow; label: string }> = [
    { value: 7, label: '7d' },
    { value: 30, label: '30d' },
    { value: 90, label: '90d' },
    { value: 180, label: '180d' },
    { value: 365, label: '1y' },
    { value: 730, label: '2y' },
    { value: 'all', label: 'All' },
  ];

  const compareMonthlyOptions: Array<{ value: CompareMonthlySpan; label: string }> = [
    { value: 6, label: '6m' },
    { value: 12, label: '12m' },
    { value: 24, label: '2y' },
    { value: 60, label: '5y' },
    { value: 'all', label: 'All' },
  ];

  // Keep selectedEcosystem & selectedIds synchronized with available packages and optional focusPackageId / focusIds
  $effect(() => {
    if (ecosystemGroups.length === 0) return;

    const batchKey = (focusIds ?? []).join(',');
    if (focusIds && focusIds.length >= 2 && batchKey !== appliedFocusBatch) {
      const firstPkg = packages.find((p) => p.id === focusIds[0]);
      if (firstPkg) {
        appliedFocusBatch = batchKey;
        const eco = inferEcosystem(firstPkg);
        selectedEcosystem = eco;
        selectedIds = focusIds.slice(0, 6);
        return;
      }
    }

    if (focusPackageId && focusPackageId !== appliedFocusId) {
      const focused = packages.find((p) => p.id === focusPackageId);
      if (focused) {
        appliedFocusId = focusPackageId;
        const eco = inferEcosystem(focused);
        selectedEcosystem = eco;
        const peers =
          ecosystemGroups.find((g) => g.ecosystem === eco)?.list.filter((p) => p.id !== focused.id) ?? [];
        selectedIds = [focused.id, ...peers.slice(0, 3).map((p) => p.id)];
        return;
      }
    }

    const currentGroup = ecosystemGroups.find((g) => g.ecosystem === selectedEcosystem);
    if (!currentGroup) {
      const preferred =
        ecosystemGroups.find((g) => g.list.length >= 2) ?? ecosystemGroups[0];
      selectedEcosystem = preferred.ecosystem;
      selectedIds = preferred.list.slice(0, 4).map((p) => p.id);
      return;
    }

    const validSet = new Set(currentGroup.list.map((p) => p.id));
    const kept = selectedIds.filter((id) => validSet.has(id));
    if (kept.length === 0) {
      selectedIds = currentGroup.list.slice(0, 4).map((p) => p.id);
    } else if (kept.length !== selectedIds.length) {
      selectedIds = kept;
    }
  });

  const activeGroupPackages = $derived(
    ecosystemGroups.find((g) => g.ecosystem === selectedEcosystem)?.list ?? []
  );

  const comparedPackages = $derived.by(() => {
    const set = new Set(selectedIds);
    return activeGroupPackages.filter((p) => set.has(p.id));
  });

  function switchEcosystem(eco: Ecosystem) {
    selectedEcosystem = eco;
    const list = ecosystemGroups.find((g) => g.ecosystem === eco)?.list ?? [];
    selectedIds = list.slice(0, 4).map((p) => p.id);
  }

  function togglePackageSelection(id: string) {
    if (selectedIds.includes(id)) {
      if (selectedIds.length <= 1) return;
      selectedIds = selectedIds.filter((x) => x !== id);
    } else {
      if (selectedIds.length >= 6) {
        selectedIds = [...selectedIds.slice(1), id];
      } else {
        selectedIds = [...selectedIds, id];
      }
    }
  }

  const needsColdArchive = $derived(
    granularity === 'daily'
      ? windowDays === 'all' || windowDays > 365
      : monthlySpan === 'all' || monthlySpan > 12
  );

  $effect(() => {
    const gran = granularity;
    const win = windowDays;
    const mSpan = monthlySpan;
    const targets = comparedPackages;
    const needCold =
      gran === 'daily' ? win === 'all' || win > 365 : mSpan === 'all' || mSpan > 12;

    if (!needCold || targets.length === 0) {
      archiveSeriesByPkg = {};
      loadingArchive = false;
      return;
    }

    const reqId = ++compareArchiveSeq;
    loadingArchive = true;
    Promise.all(
      targets.map(async (pkg) => {
        const rows =
          gran === 'monthly'
            ? await loadMergedPackageMonthlySource(pkg, mSpan)
            : await loadMergedPackageDailySeries(pkg, win);
        return [pkg.id, rows] as const;
      })
    )
      .then((entries) => {
        if (reqId !== compareArchiveSeq) return;
        const map: Record<string, DailyMetricPoint[]> = {};
        for (const [id, rows] of entries) {
          map[id] = rows;
        }
        archiveSeriesByPkg = map;
      })
      .catch(() => {
        if (reqId !== compareArchiveSeq) return;
        archiveSeriesByPkg = {};
      })
      .finally(() => {
        if (reqId === compareArchiveSeq) loadingArchive = false;
      });
  });

  function seriesForCompare(pkg: PackageRecord): DailyMetricPoint[] {
    if (needsColdArchive && archiveSeriesByPkg[pkg.id]) {
      return archiveSeriesByPkg[pkg.id];
    }
    return pkg.dailySeries;
  }

  // Raw sorted categories sliced to selected daily/monthly window
  const rawTimelineKeys = $derived.by(() => {
    const keys = new Set<string>();
    for (const pkg of comparedPackages) {
      const src = seriesForCompare(pkg);
      if (granularity === 'monthly') {
        for (const m of buildMonthlySeries(src, 'all')) {
          keys.add(m.month);
        }
      } else {
        for (const pt of src) {
          if (pt.date) keys.add(pt.date);
        }
      }
    }
    const sorted = Array.from(keys).sort();
    if (sorted.length === 0) return [];

    if (granularity === 'monthly') {
      return monthlySpan === 'all' ? sorted : sorted.slice(-monthlySpan);
    }
    if (windowDays === 'all') return sorted;

    const latestMs = Date.parse(`${sorted[sorted.length - 1]}T00:00:00Z`);
    if (!Number.isFinite(latestMs)) return sorted.slice(-windowDays);
    const cutoffStr = new Date(latestMs - (windowDays - 1) * 86400000).toISOString().slice(0, 10);
    return sorted.filter((d) => d >= cutoffStr);
  });

  // Bucket daily axes when >360 days so multi-year comparisons stay crisp and fast
  const dailyBucketGroups = $derived.by(() => {
    if (granularity === 'monthly' || rawTimelineKeys.length <= 360) {
      return rawTimelineKeys.map((k) => [k]);
    }
    const bucketSize = Math.ceil(rawTimelineKeys.length / 360);
    const groups: string[][] = [];
    for (let i = 0; i < rawTimelineKeys.length; i += bucketSize) {
      groups.push(rawTimelineKeys.slice(i, i + bucketSize));
    }
    return groups;
  });

  const timelineCategories = $derived(
    dailyBucketGroups.map((g) => g[g.length - 1])
  );

  const presentJsChannels = $derived.by(() => {
    if (selectedEcosystem !== 'javascript') return [];
    const active = JS_CHANNELS.filter((ch) =>
      comparedPackages.some(
        (pkg) =>
          Boolean(pkg.channels[ch.key]) ||
          seriesForCompare(pkg).some((pt) => (pt[ch.key] ?? 0) > 0)
      )
    );
    return active.length > 0 ? active : JS_CHANNELS;
  });

  function toggleJsChannel(ch: JsCompareChannel) {
    const enabledCount = presentJsChannels.filter((c) => enabledJsChannels[c.key]).length;
    if (enabledJsChannels[ch] && enabledCount <= 1) return;
    enabledJsChannels = { ...enabledJsChannels, [ch]: !enabledJsChannels[ch] };
  }

  const useChannelSplit = $derived(
    selectedEcosystem === 'javascript' && timelineSplitMode === 'channel'
  );

  const timelineSeries = $derived.by(() => {
    if (useChannelSplit) {
      const activeChannels = presentJsChannels.filter((c) => enabledJsChannels[c.key]);
      const seriesOut: Array<{ name: string; color: string; data: number[] }> = [];

      for (const ch of activeChannels) {
        comparedPackages.forEach((pkg, pkgIdx) => {
          const src = seriesForCompare(pkg);
          const hasCh =
            Boolean(pkg.channels[ch.key]) ||
            src.some((pt) => (pt[ch.key] ?? 0) > 0);
          if (!hasCh) return;

          const color = channelShade(ch.key, pkgIdx, dark);
          if (granularity === 'monthly') {
            const byMonth = new Map(
              buildMonthlySeries(src, ch.key).map((m) => [m.month, m[ch.key] ?? 0])
            );
            seriesOut.push({
              name: `${pkg.name} · ${ch.label}`,
              color,
              data: timelineCategories.map((ym) => byMonth.get(ym) ?? 0),
            });
          } else {
            const byDay = new Map(src.map((pt) => [pt.date, pt[ch.key] ?? 0]));
            seriesOut.push({
              name: `${pkg.name} · ${ch.label}`,
              color,
              data: dailyBucketGroups.map((grp) =>
                grp.reduce((acc, day) => acc + (byDay.get(day) ?? 0), 0)
              ),
            });
          }
        });
      }

      if (seriesOut.length > 0) return seriesOut;
    }

    return comparedPackages.map((pkg, idx) => {
      const src = seriesForCompare(pkg);
      const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
      if (granularity === 'monthly') {
        const byMonth = new Map(buildMonthlySeries(src, 'all').map((m) => [m.month, m.total]));
        return {
          name: pkg.name,
          color,
          data: timelineCategories.map((ym) => byMonth.get(ym) ?? 0),
        };
      }
      const byDay = new Map(src.map((pt) => [pt.date, pointTotal(pt)]));
      return {
        name: pkg.name,
        color,
        data: dailyBucketGroups.map((grp) =>
          grp.reduce((acc, day) => acc + (byDay.get(day) ?? 0), 0)
        ),
      };
    });
  });

  let timelineContainer = $state<HTMLDivElement | null>(null);
  let breakdownContainer = $state<HTMLDivElement | null>(null);

  const timelineTypeOptions: Array<{
    id: ChartKind;
    label: string;
    icon: typeof TrendingUp;
  }> = [
    { id: 'line', label: 'Line', icon: TrendingUp },
    { id: 'area', label: 'Area', icon: AreaChart },
    { id: 'bar', label: 'Columns', icon: BarChart3 },
    { id: 'stackedBar', label: 'Stacked', icon: Layers },
  ];

  const breakdownTypeOptions: Array<{
    id: CompareBreakdownKind;
    label: string;
    icon: typeof BarChart3;
  }> = [
    { id: 'bar', label: 'Bar', icon: BarChart3 },
    { id: 'donut', label: 'Share', icon: PieChart },
    { id: 'radar', label: 'Profile', icon: Radar },
  ];

  function buildTimelineOptions(): ApexOptions {
    const kind = timelineChartType;
    const isBar = kind === 'bar' || kind === 'stackedBar';
    const isStacked = kind === 'stackedBar';
    const apexType: 'line' | 'area' | 'bar' = kind === 'stackedBar' ? 'bar' : kind;
    const colors = timelineSeries.map((s) => s.color);

    return {
      chart: {
        type: apexType,
        stacked: isStacked,
        height: 320,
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
      theme: { mode: dark ? 'dark' : 'light' },
      colors,
      series: timelineSeries.map((s) => ({ name: s.name, data: s.data })),
      dataLabels: { enabled: false },
      plotOptions: isBar
        ? {
            bar: {
              borderRadius: isStacked ? 2 : 3,
              columnWidth: timelineCategories.length <= 10 ? '54%' : '72%',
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
            size: timelineCategories.length <= 6 ? 4 : 0,
            hover: { size: 5 },
          },
      fill:
        timelineChartType === 'area'
          ? {
              type: 'gradient',
              gradient: {
                shadeIntensity: 1,
                opacityFrom: dark ? 0.2 : 0.14,
                opacityTo: 0.01,
                stops: [0, 95, 100],
              },
            }
          : {
              type: 'solid',
              opacity: isBar ? 0.9 : 1,
            },
      grid: {
        borderColor: dark ? '#1e293b' : '#f1f5f9',
        padding: { left: 6, right: 6, top: 4, bottom: 0 },
      },
      legend: {
        show: true,
        position: 'bottom',
        fontSize: '11px',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        labels: { colors: dark ? '#cbd5e1' : '#334155' },
      },
      xaxis: {
        categories: timelineCategories,
        tickAmount: timelineCategories.length <= 8 ? Math.max(1, timelineCategories.length - 1) : 6,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          formatter: (val: string) => {
            if (!val) return '';
            if (granularity === 'daily' && val.length >= 10) {
              return rawTimelineKeys.length > 365 ? val.slice(0, 7) : val.slice(5);
            }
            return val;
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

  function buildBreakdownOptions(): ApexOptions {
    const pkgStats = comparedPackages.map((pkg) => ({
      pkg,
      stats: computePackageStats(pkg, 30),
    }));
    const colors = pkgStats.map((_, idx) => COMPARE_PALETTE[idx % COMPARE_PALETTE.length]);

    if (breakdownChartType === 'donut') {
      const totals = pkgStats.map((item) => item.stats.total30d);
      return {
        chart: {
          type: 'donut',
          height: 260,
          background: 'transparent',
          fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
          animations: { enabled: true, speed: 180 },
        },
        theme: { mode: dark ? 'dark' : 'light' },
        colors,
        labels: pkgStats.map((item) => item.pkg.name),
        series: totals.some((v) => v > 0) ? totals : pkgStats.map(() => 1),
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
          y: {
            formatter: (val: number) => formatNumber(val),
          },
        },
      };
    }

    if (breakdownChartType === 'radar') {
      const maxVol = Math.max(1, ...pkgStats.map((i) => i.stats.total30d));
      const maxPeak = Math.max(
        1,
        ...pkgStats.map((i) => Math.max(0, ...i.pkg.dailySeries.map((d) => pointTotal(d))))
      );
      const maxStars = Math.max(1, ...pkgStats.map((i) => i.pkg.repoHealth?.stars ?? 0));

      return {
        chart: {
          type: 'radar',
          height: 270,
          background: 'transparent',
          fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
          toolbar: { show: false },
          animations: { enabled: true, speed: 180 },
        },
        theme: { mode: dark ? 'dark' : 'light' },
        colors,
        series: pkgStats.map(({ pkg, stats }) => {
          const peak = Math.max(0, ...pkg.dailySeries.map((d) => pointTotal(d)));
          const stars = pkg.repoHealth?.stars ?? 0;
          const healthScore = computePackageHealth(pkg).score;
          const growthScore = Math.max(0, Math.min(100, Math.round(50 + stats.trendPct)));
          return {
            name: pkg.name,
            data: [
              Math.round((stats.total30d / maxVol) * 100),
              Math.round((peak / maxPeak) * 100),
              stars > 0 ? Math.round((stars / maxStars) * 100) : Math.min(100, pkg.releases.length * 10),
              healthScore,
              growthScore,
            ],
          };
        }),
        xaxis: {
          categories: [
            '30d Vol',
            'Peak Day',
            pkgStats.some((i) => (i.pkg.repoHealth?.stars ?? 0) > 0) ? 'Stars' : 'Releases',
            'Health',
            'Momentum',
          ],
          labels: {
            style: {
              colors: Array(5).fill(dark ? '#94a3b8' : '#475569'),
              fontSize: '10px',
              fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
            },
          },
        },
        yaxis: { show: false, max: 100, min: 0 },
        stroke: { width: 2 },
        fill: { opacity: 0.16 },
        markers: { size: 3 },
        legend: {
          position: 'bottom',
          fontSize: '11px',
          fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          labels: { colors: dark ? '#cbd5e1' : '#334155' },
        },
        tooltip: {
          theme: dark ? 'dark' : 'light',
          y: {
            formatter: (val: number) => `${val}/100 normalized`,
          },
        },
      };
    }

    // Default horizontal bar breakdown comparing 30d downloads vs CDN / prior 30d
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
      colors: ['#2563eb', '#0d9488'],
      plotOptions: {
        bar: {
          horizontal: true,
          borderRadius: 3,
          barHeight: '58%',
        },
      },
      dataLabels: { enabled: false },
      series: [
        {
          name: 'Current 30d',
          data: pkgStats.map((i) => i.stats.total30d),
        },
        {
          name: selectedEcosystem === 'javascript' ? 'CDN Hits (30d)' : 'Prior 30d',
          data: pkgStats.map((i) =>
            selectedEcosystem === 'javascript' ? i.stats.cdnHits30d : i.stats.prev30d
          ),
        },
      ],
      grid: {
        borderColor: dark ? '#1e293b' : '#f1f5f9',
      },
      xaxis: {
        categories: pkgStats.map((i) => i.pkg.name),
        labels: {
          style: {
            colors: dark ? '#64748b' : '#94a3b8',
            fontSize: '10px',
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          },
          formatter: (val: string) => formatCompact(Number(val)),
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
      legend: {
        position: 'bottom',
        fontSize: '11px',
        labels: { colors: dark ? '#94a3b8' : '#475569' },
      },
      tooltip: {
        theme: dark ? 'dark' : 'light',
        y: {
          formatter: (val: number) => formatNumber(val),
        },
      },
    };
  }

  $effect(() => {
    const el = timelineContainer;
    const cats = timelineCategories;
    const s = timelineSeries;
    const isDark = dark;
    const type = timelineChartType;
    const gran = granularity;
    const isLoading = loadingArchive;
    void isDark;
    void type;
    void gran;

    if (isLoading || !el || cats.length === 0 || s.length === 0) return;

    const instance = new ApexCharts(el, buildTimelineOptions());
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
    const el = breakdownContainer;
    const list = comparedPackages;
    const isDark = dark;
    const kind = breakdownChartType;
    const eco = selectedEcosystem;
    void isDark;
    void kind;
    void eco;

    if (!el || list.length === 0) return;

    const instance = new ApexCharts(el, buildBreakdownOptions());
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
  <!-- Ecosystem Picker (Same-Kind Scope) -->
  <section class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Same-Kind Package Comparison
        </h2>
        <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Select an ecosystem to benchmark multiple packages of the same type side-by-side.
        </p>
      </div>

      <button
        type="button"
        onclick={() => onOpenAddModal(selectedEcosystem)}
        class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0"
      >
        <Plus class="h-3.5 w-3.5" />
        Add {ecosystemLabel(selectedEcosystem)} Package
      </button>
    </div>

    {#if ecosystemGroups.length === 0}
      <div class="mt-4 rounded-md border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        No packages tracked yet. Track at least two packages in the same ecosystem to compare them.
      </div>
    {:else}
      <!-- Ecosystem Tabs -->
      <div class="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Select ecosystem">
        {#each ecosystemGroups as grp}
          <button
            type="button"
            onclick={() => switchEcosystem(grp.ecosystem)}
            class="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {selectedEcosystem === grp.ecosystem
              ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'}"
          >
            <span>{grp.label}</span>
            <span class="font-mono text-[11px] opacity-75 tabular-nums">{grp.list.length}</span>
          </button>
        {/each}
      </div>

      <!-- Same-Kind Package Check Selector -->
      {#if activeGroupPackages.length > 0}
        <div class="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              Comparing {comparedPackages.length} of {activeGroupPackages.length} {ecosystemLabel(selectedEcosystem)} packages (up to 6)
            </span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                onclick={() => (selectedIds = activeGroupPackages.slice(0, 4).map((p) => p.id))}
                class="text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                Top 4
              </button>
              <span>·</span>
              <button
                type="button"
                onclick={() => (selectedIds = activeGroupPackages.slice(0, 6).map((p) => p.id))}
                class="text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                Max 6
              </button>
            </div>
          </div>

          <div class="mt-2.5 flex flex-wrap gap-1.5">
            {#each activeGroupPackages as pkg (pkg.id)}
              {@const activeIndex = comparedPackages.findIndex((c) => c.id === pkg.id)}
              {@const isChecked = activeIndex >= 0}
              {@const dotColor = isChecked ? COMPARE_PALETTE[activeIndex % COMPARE_PALETTE.length] : undefined}
              <button
                type="button"
                onclick={() => togglePackageSelection(pkg.id)}
                aria-pressed={isChecked}
                class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer {isChecked
                  ? 'border-slate-300 bg-slate-100 font-medium text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:bg-slate-900'}"
              >
                <span
                  class="h-2 w-2 rounded-xs shrink-0"
                  style="background-color: {dotColor ?? 'currentColor'}; opacity: {isChecked ? 1 : 0.35}"
                ></span>
                {pkg.name}
              </button>
            {/each}
          </div>
        </div>
      {/if}
    {/if}
  </section>

  {#if activeGroupPackages.length < 2}
    <section class="rounded-lg border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
      <p class="text-sm font-medium text-slate-900 dark:text-slate-100">
        Need at least two {ecosystemLabel(selectedEcosystem)} packages to compare
      </p>
      <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
        You currently track {activeGroupPackages.length} {ecosystemLabel(selectedEcosystem)} package{activeGroupPackages.length === 1 ? '' : 's'}. Add another to chart head-to-head downloads and trends.
      </p>
      <button
        type="button"
        onclick={() => onOpenAddModal(selectedEcosystem)}
        class="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer"
      >
        <Plus class="h-3.5 w-3.5" />
        Track Another {ecosystemLabel(selectedEcosystem)} Package
      </button>
    </section>
  {:else if comparedPackages.length > 0}
    <!-- Head-to-Head Timeline / MoM Comparison Chart -->
    <section class="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {granularity === 'monthly' ? 'Month-on-Month Package Comparison' : 'Daily Volume Comparison'}
          </h3>
          <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {#if useChannelSplit}
              Separate npm, jsDelivr, JSR, and UMD series · hue by registry, shade by package
            {:else}
              {selectedEcosystem === 'javascript' ? 'Combined downloads & CDN hits' : 'Combined registry downloads'} across {comparedPackages.length} {ecosystemLabel(selectedEcosystem)} packages
            {/if}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          {#if selectedEcosystem === 'javascript'}
            <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                onclick={() => (timelineSplitMode = 'channel')}
                class="rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {timelineSplitMode === 'channel'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
              >
                By Channel
              </button>
              <button
                type="button"
                onclick={() => (timelineSplitMode = 'combined')}
                class="rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {timelineSplitMode === 'combined'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
              >
                Combined
              </button>
            </div>
          {/if}

          <!-- Daily vs Month-on-Month Toggle -->
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onclick={() => (granularity = 'daily')}
              class="rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {granularity === 'daily'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              Daily
            </button>
            <button
              type="button"
              onclick={() => (granularity = 'monthly')}
              class="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {granularity === 'monthly'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              <Calendar class="h-3 w-3" />
              Month-on-Month
            </button>
          </div>

          <!-- Chart Type Selector -->
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            {#each timelineTypeOptions as opt}
              {@const Icon = opt.icon}
              <button
                type="button"
                onclick={() => (timelineChartType = opt.id)}
                title="{opt.label} chart"
                aria-label="{opt.label} chart"
                class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {timelineChartType === opt.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
              >
                <Icon class="h-3.5 w-3.5" />
                <span class="hidden md:inline">{opt.label}</span>
              </button>
            {/each}
          </div>

          {#if granularity === 'daily'}
            <div class="flex flex-wrap items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              {#each compareDailyOptions as opt}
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
          {:else}
            <div class="flex flex-wrap items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
              {#each compareMonthlyOptions as opt}
                <button
                  type="button"
                  onclick={() => (monthlySpan = opt.value)}
                  class="rounded px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {monthlySpan === opt.value
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
                >
                  {opt.label}
                </button>
              {/each}
            </div>
          {/if}
        </div>
      </div>

      {#if useChannelSplit && presentJsChannels.length > 0}
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter registry channels">
            {#each presentJsChannels as ch}
              <button
                type="button"
                onclick={() => toggleJsChannel(ch.key)}
                class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {enabledJsChannels[ch.key]
                  ? 'border-slate-300 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                  : 'border-transparent bg-transparent text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300'}"
              >
                <span
                  class="h-2 w-2 rounded-xs shrink-0"
                  style="background-color: {enabledJsChannels[ch.key] ? ch.baseColor : 'currentColor'}"
                ></span>
                {ch.label}
              </button>
            {/each}
          </div>

          <div class="flex flex-wrap items-center gap-2.5 text-[10px] text-slate-500 dark:text-slate-400">
            {#each comparedPackages as pkg, pIdx (pkg.id)}
              <span class="inline-flex items-center gap-1 font-mono">
                <span
                  class="inline-flex h-2 w-4 overflow-hidden rounded-xs"
                  title="{pkg.name} shade depth"
                >
                  {#each presentJsChannels.filter((c) => enabledJsChannels[c.key]) as ch}
                    <span class="flex-1" style="background-color: {channelShade(ch.key, pIdx, dark)}"></span>
                  {/each}
                </span>
                <span>{pkg.name}</span>
              </span>
            {/each}
          </div>
        </div>
      {/if}

      {#if loadingArchive}
        <div
          class="mt-3 flex flex-col justify-end gap-2 rounded-md border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
          style="height: 320px"
          aria-busy="true"
        >
          <div class="flex h-full items-end gap-2">
            {#each Array.from({ length: 16 }) as _, i}
              <div
                class="flex-1 animate-pulse rounded-xs bg-slate-200 dark:bg-slate-800"
                style="height: {25 + ((i * 17) % 60)}%"
              ></div>
            {/each}
          </div>
          <div class="text-center font-mono text-[11px] text-slate-400 dark:text-slate-500">
            Loading multi-year telemetry for {comparedPackages.length} packages...
          </div>
        </div>
      {:else if timelineCategories.length === 0}
        <div class="flex h-60 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          Sync selected packages to populate comparison data.
        </div>
      {:else}
        <div class="mt-3 w-full" style="min-height: 320px" bind:this={timelineContainer}></div>
      {/if}
    </section>

    <!-- 2-Column Split: Share/Profile Breakdown + Side-by-Side Metric Table -->
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-5">
      <section class="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
              30d Share & Profile
            </h3>
            <p class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Switch between horizontal bars, share donut, or normalized radar
            </p>
          </div>
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            {#each breakdownTypeOptions as opt}
              {@const Icon = opt.icon}
              <button
                type="button"
                onclick={() => (breakdownChartType = opt.id)}
                title="{opt.label} chart"
                aria-label="{opt.label} chart"
                class="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {breakdownChartType === opt.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
              >
                <Icon class="h-3 w-3" />
                <span>{opt.label}</span>
              </button>
            {/each}
          </div>
        </div>
        {#if comparedPackages.some((pkg) => packageHasVolume(pkg))}
          <div class="mt-3 w-full" style="min-height: 260px" bind:this={breakdownContainer}></div>
        {:else}
          <p class="py-9 text-center text-xs text-slate-500 dark:text-slate-400">Daily history unavailable for the selected packages.</p>
        {/if}
      </section>

      <section class="rounded-lg border border-slate-200 bg-white lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
        <div class="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Side-by-Side Benchmark
          </h3>
        </div>
        <div class="smooth-scroll overflow-x-auto">
          <table class="w-full border-collapse text-left text-xs">
            <thead>
              <tr class="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th class="py-2.5 pr-3 pl-5 font-medium whitespace-nowrap">Package</th>
                <th class="px-3 py-2.5 font-medium whitespace-nowrap">Version</th>
                <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">30d Volume</th>
                <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">
                  {selectedEcosystem === 'javascript' ? 'CDN Hits' : 'Lifetime'}
                </th>
                <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">Trend</th>
                <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">Health</th>
                <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">Stars</th>
                <th class="py-2.5 pr-5 pl-3 text-right font-medium whitespace-nowrap">
                  {selectedEcosystem === 'javascript' ? 'Gzip / Size' : 'Size'}
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80">
              {#each comparedPackages as pkg, idx (pkg.id)}
                {@const st = computePackageStats(pkg, 30)}
                {@const health = computePackageHealth(pkg)}
                {@const advCount = pkg.advisories?.length ?? 0}
                {@const reach = selectedEcosystem === 'javascript' ? st.cdnHits30d : pkg.lifetimeDownloads}
                {@const hasVolume = packageHasVolume(pkg)}
                <tr
                  onclick={() => onSelectPackage(pkg)}
                  class="cursor-pointer transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-800/50"
                >
                  <td class="py-2.5 pr-3 pl-5 whitespace-nowrap">
                    <div class="flex items-center gap-2">
                      <span
                        class="h-2.5 w-2.5 rounded-xs shrink-0"
                        style="background-color: {COMPARE_PALETTE[idx % COMPARE_PALETTE.length]}"
                      ></span>
                      <span class="font-mono font-medium text-slate-900 dark:text-slate-100">{pkg.name}</span>
                    </div>
                  </td>
                  <td class="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                    {pkg.latestVersion ? `v${pkg.latestVersion}` : 'Unknown'}
                  </td>
                  <td
                    class="px-3 py-2.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100"
                    title={!hasVolume ? 'Daily history unavailable for this period' : formatNumber(st.total30d)}
                  >
                    <div>{!hasVolume ? '—' : formatCompact(st.total30d)}</div>
                    {#if selectedEcosystem === 'javascript' && st.total30d > 0}
                      <div class="mt-0.5 text-[10px] font-normal text-slate-400 dark:text-slate-500">
                        npm {formatCompact(st.npm30d)}{st.jsdelivr30d > 0 ? ` · jsD ${formatCompact(st.jsdelivr30d)}` : ''}{st.jsr30d > 0 ? ` · JSR ${formatCompact(st.jsr30d)}` : ''}{st.umd30d > 0 ? ` · UMD ${formatCompact(st.umd30d)}` : ''}
                      </div>
                    {/if}
                  </td>
                  <td class="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                    {reach !== undefined && (selectedEcosystem !== 'javascript' || packageHasCdn(pkg)) ? formatCompact(reach) : '—'}
                  </td>
                  <td
                    class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                    style="color: {trendColor(st.trendPct, dark)}"
                  >
                    {hasVolume ? formatSignedPct(st.trendPct) : '—'}
                  </td>
                  <td class="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <span
                      class="font-semibold {health.score >= 75
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : health.score >= 50
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'}"
                    >
                      {pkg.lastSyncedAt || pkg.releases.length ? health.score : '—'}
                    </span>
                    {#if advCount > 0}
                      <span class="ml-1 text-[10px] text-rose-500">({advCount} CVE)</span>
                    {:else if pkg.deprecated}
                      <span class="ml-1 text-[10px] text-amber-500">(Depr)</span>
                    {/if}
                  </td>
                  <td class="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300">
                    {pkg.repoHealth ? formatCompact(pkg.repoHealth.stars) : '—'}
                  </td>
                  <td class="py-2.5 pr-5 pl-3 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                    {#if pkg.bundleMetrics}
                      {pkg.bundleMetrics.gzipKb} KB gz
                    {:else if pkg.unpackedSizeKb}
                      {pkg.unpackedSizeKb} KB
                    {:else}
                      —
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  {/if}
</div>
