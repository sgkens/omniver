import type {
  DailyMetricPoint,
  Ecosystem,
  PackageRecord,
  PackageStatsSummary,
  RegistryChannel,
} from './types';

export function inferEcosystem(pkg: Pick<PackageRecord, 'ecosystem' | 'channels'>): Ecosystem {
  if (pkg.ecosystem) return pkg.ecosystem;
  if (pkg.channels.rubygems && !pkg.channels.npm && !pkg.channels.jsr) return 'ruby';
  if (pkg.channels.pypi && !pkg.channels.npm && !pkg.channels.jsr) return 'python';
  if (pkg.channels.cargo && !pkg.channels.npm && !pkg.channels.jsr) return 'rust';
  if (pkg.channels.composer && !pkg.channels.npm && !pkg.channels.jsr) return 'php';
  if (pkg.channels.nuget && !pkg.channels.npm && !pkg.channels.jsr) return 'dotnet';
  if (pkg.channels.choco && !pkg.channels.npm && !pkg.channels.jsr) return 'chocolatey';
  if (pkg.channels.psgallery && !pkg.channels.npm && !pkg.channels.jsr) return 'powershell';
  return 'javascript';
}

export function ecosystemLabel(eco: Ecosystem): string {
  switch (eco) {
    case 'javascript':
      return 'JavaScript';
    case 'ruby':
      return 'RubyGems';
    case 'python':
      return 'Python';
    case 'rust':
      return 'Cargo (Rust)';
    case 'php':
      return 'Composer (PHP)';
    case 'dotnet':
      return 'NuGet (.NET)';
    case 'chocolatey':
      return 'Chocolatey';
    case 'powershell':
      return 'PSGallery';
  }
}

export function primaryChannelForEcosystem(eco: Ecosystem): RegistryChannel {
  switch (eco) {
    case 'ruby':
      return 'rubygems';
    case 'python':
      return 'pypi';
    case 'rust':
      return 'cargo';
    case 'php':
      return 'composer';
    case 'dotnet':
      return 'nuget';
    case 'chocolatey':
      return 'choco';
    case 'powershell':
      return 'psgallery';
    default:
      return 'npm';
  }
}

export function ecosystemSupportsCdn(eco: Ecosystem): boolean {
  return eco === 'javascript';
}

export function ecosystemTelemetryMode(
  eco: Ecosystem
): 'daily' | 'daily-snapshot' | 'cumulative' {
  if (eco === 'dotnet' || eco === 'chocolatey' || eco === 'powershell') {
    return 'cumulative';
  }
  if (eco === 'php') {
    return 'daily-snapshot';
  }
  return 'daily';
}

export function sanitizePackageRecord(pkg: PackageRecord): PackageRecord {
  const eco = inferEcosystem(pkg);
  const primary = primaryChannelForEcosystem(eco);

  if (eco === 'javascript') {
    const cleanChannels = {
      npm: pkg.channels.npm || undefined,
      jsr: pkg.channels.jsr || undefined,
      jsdelivr: pkg.channels.jsdelivr || undefined,
      umd: pkg.channels.umd || undefined,
    };
    const cleanedSeries = pkg.dailySeries.map((pt) => ({
      date: pt.date,
      npm: pt.npm || 0,
      jsr: pt.jsr || 0,
      jsdelivr: pt.jsdelivr || 0,
      umd: pt.umd || 0,
    }));
    return {
      ...pkg,
      ecosystem: eco,
      channels: cleanChannels,
      dailySeries: cleanedSeries,
    };
  }

  const primarySlug = pkg.channels[primary] || pkg.name;
  const cleanChannels: PackageRecord['channels'] = {
    [primary]: primarySlug,
  };
  const cleanedSeries = pkg.dailySeries.map((pt) => ({
    date: pt.date,
    npm: 0,
    jsr: 0,
    jsdelivr: 0,
    umd: 0,
    [primary]: Number(pt[primary] ?? 0) || 0,
  }));

  const osvSupported =
    eco === 'python' || eco === 'ruby' || eco === 'rust' || eco === 'php' || eco === 'dotnet';

  return {
    ...pkg,
    ecosystem: eco,
    channels: cleanChannels,
    bundleMetrics: undefined,
    deprecated: undefined,
    advisories: osvSupported ? pkg.advisories : undefined,
    dailySeries: cleanedSeries,
  };
}

export function parseScope(pkgName: string, ecosystem: Ecosystem = 'javascript'): string {
  const trimmed = pkgName.trim();
  if (ecosystem === 'ruby') return 'ruby';
  if (ecosystem === 'python') return 'python';
  if (ecosystem === 'rust') return 'cargo';
  if (ecosystem === 'php') {
    if (trimmed.includes('/')) {
      return trimmed.split('/')[0] || 'composer';
    }
    return 'composer';
  }
  if (ecosystem === 'dotnet') return 'nuget';
  if (ecosystem === 'chocolatey') return 'choco';
  if (ecosystem === 'powershell') return 'psgallery';
  if (trimmed.startsWith('@') && trimmed.includes('/')) {
    return trimmed.split('/')[0];
  }
  return 'unscoped';
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('en-US').format(Math.round(value));
}

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

export function formatSignedPct(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0.0%';
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(1)}%`;
}

/**
 * Returns an accessible CSS color string whose green saturation/vibrancy
 * increases smoothly as positive growth percentage climbs.
 */
export function trendColor(trendPct: number, dark = false): string {
  if (!Number.isFinite(trendPct) || trendPct === 0) {
    return dark ? '#94a3b8' : '#64748b';
  }
  if (trendPct < 0) {
    return dark ? '#f87171' : '#dc2626';
  }
  // Perceptual curve: distinct progression across +1%, +5%, +15%, +40%, +100%+
  const t = Math.min(1, Math.log10(1 + trendPct) / Math.log10(101));
  const hue = Math.round(148 - t * 6);
  if (dark) {
    const sat = Math.round(30 + t * 62); // 30% -> 92%
    const light = Math.round(64 - t * 8); // 64% -> 56%
    return `hsl(${hue}, ${sat}%, ${light}%)`;
  }
  const sat = Math.round(34 + t * 56); // 34% -> 90%
  const light = Math.round(42 - t * 12); // 42% -> 30%
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

export function formatRelativeDate(isoOrDate: string | null): string {
  if (!isoOrDate) return 'Never';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return d.toISOString().slice(0, 10);
}

export function pointTotal(pt: DailyMetricPoint): number {
  return (
    (pt.npm || 0) +
    (pt.jsr || 0) +
    (pt.jsdelivr || 0) +
    (pt.umd || 0) +
    (pt.rubygems || 0) +
    (pt.pypi || 0) +
    (pt.cargo || 0) +
    (pt.composer || 0) +
    (pt.nuget || 0) +
    (pt.choco || 0) +
    (pt.psgallery || 0)
  );
}

export interface MonthlyMetricPoint extends DailyMetricPoint {
  month: string; // YYYY-MM
  label: string; // e.g. 'Dec 2026'
  total: number;
  momPct: number | null;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return ym;
  return `${MONTH_NAMES[idx]} ${y}`;
}

export function buildMonthlySeries(
  series: DailyMetricPoint[],
  activeChannel: RegistryChannel | 'all' = 'all'
): MonthlyMetricPoint[] {
  const byMonth = new Map<string, DailyMetricPoint>();
  for (const pt of series) {
    if (!pt.date || pt.date.length < 7) continue;
    const month = pt.date.slice(0, 7);
    const cur = byMonth.get(month) ?? {
      date: month,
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
    cur.npm += pt.npm || 0;
    cur.jsr += pt.jsr || 0;
    cur.jsdelivr += pt.jsdelivr || 0;
    cur.umd += pt.umd || 0;
    cur.rubygems = (cur.rubygems ?? 0) + (pt.rubygems || 0);
    cur.pypi = (cur.pypi ?? 0) + (pt.pypi || 0);
    cur.cargo = (cur.cargo ?? 0) + (pt.cargo || 0);
    cur.composer = (cur.composer ?? 0) + (pt.composer || 0);
    cur.nuget = (cur.nuget ?? 0) + (pt.nuget || 0);
    cur.choco = (cur.choco ?? 0) + (pt.choco || 0);
    cur.psgallery = (cur.psgallery ?? 0) + (pt.psgallery || 0);
    byMonth.set(month, cur);
  }

  const sorted = Array.from(byMonth.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const result: MonthlyMetricPoint[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const [month, pt] = sorted[i];
    const total = activeChannel === 'all' ? pointTotal(pt) : (pt[activeChannel] ?? 0);
    const prevTotal = i > 0 ? result[i - 1].total : 0;
    const momPct = i > 0 && prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : null;
    result.push({
      ...pt,
      month,
      label: formatMonthLabel(month),
      total,
      momPct,
    });
  }

  return result;
}

export function computePackageStats(pkg: PackageRecord, windowDays = 30): PackageStatsSummary {
  const sorted = [...pkg.dailySeries].sort((a, b) => a.date.localeCompare(b.date));
  const recent = sorted.slice(-windowDays);
  const previous = sorted.slice(
    Math.max(0, sorted.length - windowDays * 2),
    Math.max(0, sorted.length - windowDays)
  );

  let npm30d = 0;
  let jsr30d = 0;
  let jsdelivr30d = 0;
  let umd30d = 0;
  let rubygems30d = 0;
  let pypi30d = 0;
  let cargo30d = 0;
  let composer30d = 0;
  let nuget30d = 0;
  let choco30d = 0;
  let psgallery30d = 0;

  for (const pt of recent) {
    npm30d += pt.npm || 0;
    jsr30d += pt.jsr || 0;
    jsdelivr30d += pt.jsdelivr || 0;
    umd30d += pt.umd || 0;
    rubygems30d += pt.rubygems || 0;
    pypi30d += pt.pypi || 0;
    cargo30d += pt.cargo || 0;
    composer30d += pt.composer || 0;
    nuget30d += pt.nuget || 0;
    choco30d += pt.choco || 0;
    psgallery30d += pt.psgallery || 0;
  }

  let prev30d = 0;
  for (const pt of previous) {
    prev30d += pointTotal(pt);
  }

  const eco = inferEcosystem(pkg);
  const total30d =
    npm30d +
    jsr30d +
    jsdelivr30d +
    umd30d +
    rubygems30d +
    pypi30d +
    cargo30d +
    composer30d +
    nuget30d +
    choco30d +
    psgallery30d;
  const cdnHits30d = eco === 'javascript' ? jsdelivr30d + umd30d : 0;

  let trendPct = 0;
  if (prev30d > 0) {
    trendPct = ((total30d - prev30d) / prev30d) * 100;
  } else if (recent.length >= 14) {
    const half = Math.floor(recent.length / 2);
    const firstHalf = recent.slice(0, half).reduce((acc, p) => acc + pointTotal(p), 0);
    const secondHalf = recent.slice(half).reduce((acc, p) => acc + pointTotal(p), 0);
    if (firstHalf > 0) {
      trendPct = ((secondHalf - firstHalf) / firstHalf) * 100;
    }
  }

  const sparkline = recent.slice(-14).map((p) => pointTotal(p));

  return {
    npm30d,
    jsr30d,
    jsdelivr30d,
    umd30d,
    rubygems30d,
    pypi30d,
    cargo30d,
    composer30d,
    nuget30d,
    choco30d,
    psgallery30d,
    total30d,
    cdnHits30d,
    prev30d,
    trendPct,
    sparkline,
  };
}

export const HOT_WINDOW_DAYS = 365;

export function mergeDailySeriesFull(
  existing: DailyMetricPoint[],
  incoming: Map<string, Partial<DailyMetricPoint>>
): DailyMetricPoint[] {
  const byDate = new Map<string, DailyMetricPoint>();
  for (const pt of existing) {
    if (!pt.date) continue;
    byDate.set(pt.date, {
      date: pt.date,
      npm: pt.npm || 0,
      jsr: pt.jsr || 0,
      jsdelivr: pt.jsdelivr || 0,
      umd: pt.umd || 0,
      rubygems: pt.rubygems || 0,
      pypi: pt.pypi || 0,
      cargo: pt.cargo || 0,
      composer: pt.composer || 0,
      nuget: pt.nuget || 0,
      choco: pt.choco || 0,
      psgallery: pt.psgallery || 0,
    });
  }
  for (const [date, patch] of incoming.entries()) {
    if (!date) continue;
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
    byDate.set(date, {
      date,
      npm: patch.npm !== undefined ? patch.npm : prev.npm,
      jsr: patch.jsr !== undefined ? patch.jsr : prev.jsr,
      jsdelivr: patch.jsdelivr !== undefined ? patch.jsdelivr : prev.jsdelivr,
      umd: patch.umd !== undefined ? patch.umd : prev.umd,
      rubygems: patch.rubygems !== undefined ? patch.rubygems : prev.rubygems ?? 0,
      pypi: patch.pypi !== undefined ? patch.pypi : prev.pypi ?? 0,
      cargo: patch.cargo !== undefined ? patch.cargo : prev.cargo ?? 0,
      composer: patch.composer !== undefined ? patch.composer : prev.composer ?? 0,
      nuget: patch.nuget !== undefined ? patch.nuget : prev.nuget ?? 0,
      choco: patch.choco !== undefined ? patch.choco : prev.choco ?? 0,
      psgallery: patch.psgallery !== undefined ? patch.psgallery : prev.psgallery ?? 0,
    });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function splitHotAndColdSeries(
  allPoints: DailyMetricPoint[],
  hotDays = HOT_WINDOW_DAYS
): {
  hotSeries: DailyMetricPoint[];
  coldSeries: DailyMetricPoint[];
  allSeries: DailyMetricPoint[];
} {
  const sorted = [...allPoints]
    .filter((pt) => Boolean(pt.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length <= hotDays) {
    return { hotSeries: sorted, coldSeries: [], allSeries: sorted };
  }
  const splitIdx = sorted.length - hotDays;
  return {
    coldSeries: sorted.slice(0, splitIdx),
    hotSeries: sorted.slice(splitIdx),
    allSeries: sorted,
  };
}

export function mergeDailySeries(
  existing: DailyMetricPoint[],
  incoming: Map<string, Partial<DailyMetricPoint>>
): DailyMetricPoint[] {
  return mergeDailySeriesFull(existing, incoming).slice(-HOT_WINDOW_DAYS);
}

export function downsampleDailySeries(
  series: DailyMetricPoint[],
  maxPoints = 380
): DailyMetricPoint[] {
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length <= maxPoints) return sorted;

  const bucketSize = Math.ceil(sorted.length / maxPoints);
  const out: DailyMetricPoint[] = [];
  for (let i = 0; i < sorted.length; i += bucketSize) {
    const slice = sorted.slice(i, i + bucketSize);
    if (slice.length === 0) continue;
    const agg: DailyMetricPoint = {
      date: slice[slice.length - 1].date,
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
    for (const pt of slice) {
      agg.npm += pt.npm || 0;
      agg.jsr += pt.jsr || 0;
      agg.jsdelivr += pt.jsdelivr || 0;
      agg.umd += pt.umd || 0;
      agg.rubygems = (agg.rubygems ?? 0) + (pt.rubygems || 0);
      agg.pypi = (agg.pypi ?? 0) + (pt.pypi || 0);
      agg.cargo = (agg.cargo ?? 0) + (pt.cargo || 0);
      agg.composer = (agg.composer ?? 0) + (pt.composer || 0);
      agg.nuget = (agg.nuget ?? 0) + (pt.nuget || 0);
      agg.choco = (agg.choco ?? 0) + (pt.choco || 0);
      agg.psgallery = (agg.psgallery ?? 0) + (pt.psgallery || 0);
    }
    out.push(agg);
  }
  return out;
}

export function channelLabel(channel: RegistryChannel): string {
  switch (channel) {
    case 'npm':
      return 'npm';
    case 'jsr':
      return 'JSR';
    case 'jsdelivr':
      return 'jsDelivr';
    case 'umd':
      return 'UMD / unpkg';
    case 'rubygems':
      return 'RubyGems';
    case 'pypi':
      return 'PyPI';
    case 'cargo':
      return 'Cargo';
    case 'composer':
      return 'Composer';
    case 'nuget':
      return 'NuGet';
    case 'choco':
      return 'Chocolatey';
    case 'psgallery':
      return 'PSGallery';
  }
}

export function slugId(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9@/_-]+/g, '-');
}

export function safeExternalUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return undefined;
}

export interface PackageHealthBreakdown {
  score: number; // 0-100
  status: 'Healthy' | 'Watch' | 'Needs Attention';
  pillars: Array<{
    label: string;
    score: number;
    max: number;
    detail: string;
  }>;
  daysSinceLastRelease: number | null;
  daysSinceRepoPush: number | null;
}

export function computePackageHealth(
  pkg: PackageRecord,
  staleDaysThreshold = 180
): PackageHealthBreakdown {
  const stats = computePackageStats(pkg, 30);
  const now = Date.now();

  // 1. Download Momentum (0-25)
  let momentumScore = 10;
  let momentumDetail = 'No 30d volume recorded';
  if (stats.total30d > 0 || (pkg.lifetimeDownloads ?? 0) > 0) {
    if (stats.trendPct >= 10) {
      momentumScore = 25;
      momentumDetail = `Strong growth (${formatSignedPct(stats.trendPct)})`;
    } else if (stats.trendPct >= 0) {
      momentumScore = 22;
      momentumDetail = `Steady adoption (${formatSignedPct(stats.trendPct)})`;
    } else if (stats.trendPct >= -15) {
      momentumScore = 17;
      momentumDetail = `Minor dip (${formatSignedPct(stats.trendPct)})`;
    } else {
      momentumScore = 11;
      momentumDetail = `Declining volume (${formatSignedPct(stats.trendPct)})`;
    }
  }

  // 2. Release & Repo Activity (0-25)
  const latestRelDate = pkg.releases[0]?.date;
  const daysSinceLastRelease = latestRelDate
    ? Math.max(0, Math.floor((now - new Date(latestRelDate).getTime()) / 86400000))
    : null;
  const pushedAt = pkg.repoHealth?.pushedAt;
  const daysSinceRepoPush = pushedAt
    ? Math.max(0, Math.floor((now - new Date(pushedAt).getTime()) / 86400000))
    : null;

  const freshestDays =
    daysSinceRepoPush !== null && daysSinceLastRelease !== null
      ? Math.min(daysSinceRepoPush, daysSinceLastRelease)
      : (daysSinceRepoPush ?? daysSinceLastRelease);

  let activityScore = 12;
  let activityDetail = 'No recent release timestamp';
  if (pkg.repoHealth?.archived) {
    activityScore = 4;
    activityDetail = 'Repository archived';
  } else if (freshestDays !== null) {
    if (freshestDays <= 60) {
      activityScore = 25;
      activityDetail = `Active (${freshestDays}d ago)`;
    } else if (freshestDays <= staleDaysThreshold) {
      activityScore = 20;
      activityDetail = `Maintained (${freshestDays}d ago)`;
    } else if (freshestDays <= 365) {
      activityScore = 12;
      activityDetail = `Quiet (${freshestDays}d ago)`;
    } else {
      activityScore = 6;
      activityDetail = `Stale (${freshestDays}d ago)`;
    }
  }

  // 3. Metadata, Docs & Footprint (0-25)
  let metaScore = 0;
  const metaNotes: string[] = [];
  if (pkg.description) metaScore += 5;
  if (pkg.repository || pkg.homepage) {
    metaScore += 6;
    metaNotes.push('linked source');
  }
  if (pkg.license || pkg.repoHealth?.license) {
    metaScore += 6;
    metaNotes.push(pkg.license || pkg.repoHealth?.license || 'licensed');
  }
  if ((pkg.repoHealth?.stars ?? 0) >= 50) {
    metaScore += 4;
  } else if (pkg.releases.length >= 2) {
    metaScore += 3;
  }
  const gzipKb = pkg.bundleMetrics?.gzipKb;
  if (gzipKb !== undefined) {
    if (gzipKb <= 30) {
      metaScore += 4;
      metaNotes.push(`${gzipKb} KB gzip`);
    } else if (gzipKb <= 120) {
      metaScore += 2;
      metaNotes.push(`${gzipKb} KB gzip`);
    }
  } else if (pkg.unpackedSizeKb) {
    metaScore += 3;
  }
  metaScore = Math.min(25, metaScore);
  const metaDetail = metaNotes.length > 0 ? metaNotes.join(' · ') : 'Basic metadata';

  // 4. Security & Maintenance (0-25)
  const advisories = pkg.advisories ?? [];
  let securityScore = 25;
  let securityDetail = 'No known OSV advisories';
  if (pkg.deprecated) {
    securityScore = 4;
    securityDetail = 'Package deprecated';
  } else if (advisories.length > 0) {
    const hasCritOrHigh = advisories.some(
      (a) => a.severity === 'CRITICAL' || a.severity === 'HIGH'
    );
    securityScore = hasCritOrHigh ? 5 : 13;
    securityDetail = `${advisories.length} OSV ${advisories.length === 1 ? 'advisory' : 'advisories'}`;
  }

  const score = Math.max(0, Math.min(100, momentumScore + activityScore + metaScore + securityScore));
  const status: PackageHealthBreakdown['status'] =
    score >= 75 ? 'Healthy' : score >= 50 ? 'Watch' : 'Needs Attention';

  return {
    score,
    status,
    pillars: [
      { label: 'Momentum', score: momentumScore, max: 25, detail: momentumDetail },
      { label: 'Activity', score: activityScore, max: 25, detail: activityDetail },
      { label: 'Footprint & Docs', score: metaScore, max: 25, detail: metaDetail },
      { label: 'Security', score: securityScore, max: 25, detail: securityDetail },
    ],
    daysSinceLastRelease,
    daysSinceRepoPush,
  };
}

function csvCell(v: string | number | undefined | null): string {
  const s = v === undefined || v === null ? '' : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}

export function buildTimeSeriesCsv(
  packages: PackageRecord[],
  seriesOverrides?: Map<string, DailyMetricPoint[]>
): string {
  const header = [
    'date',
    'package',
    'ecosystem',
    'scope',
    'total',
    'npm',
    'jsr',
    'jsdelivr',
    'umd',
    'rubygems',
    'pypi',
    'cargo',
    'composer',
    'nuget',
    'choco',
    'psgallery',
  ].join(',');
  const rows: string[] = [header];
  for (const pkg of packages) {
    const eco = inferEcosystem(pkg);
    const sourceSeries = seriesOverrides?.get(pkg.id) ?? pkg.dailySeries;
    const sorted = [...sourceSeries].sort((a, b) => a.date.localeCompare(b.date));
    for (const pt of sorted) {
      rows.push(
        [
          csvCell(pt.date),
          csvCell(pkg.name),
          csvCell(eco),
          csvCell(pkg.scope),
          pointTotal(pt),
          pt.npm || 0,
          pt.jsr || 0,
          pt.jsdelivr || 0,
          pt.umd || 0,
          pt.rubygems || 0,
          pt.pypi || 0,
          pt.cargo || 0,
          pt.composer || 0,
          pt.nuget || 0,
          pt.choco || 0,
          pt.psgallery || 0,
        ].join(',')
      );
    }
  }
  return rows.join('\n');
}

export function buildMonthlyCsv(
  packages: PackageRecord[],
  seriesOverrides?: Map<string, DailyMetricPoint[]>
): string {
  const header = ['month', 'package', 'ecosystem', 'scope', 'monthly_total', 'mom_change_pct'].join(',');
  const rows: string[] = [header];
  for (const pkg of packages) {
    const eco = inferEcosystem(pkg);
    const sourceSeries = seriesOverrides?.get(pkg.id) ?? pkg.dailySeries;
    const monthly = buildMonthlySeries(sourceSeries, 'all');
    for (const m of monthly) {
      rows.push(
        [
          csvCell(m.month),
          csvCell(pkg.name),
          csvCell(eco),
          csvCell(pkg.scope),
          m.total,
          m.momPct !== null ? m.momPct.toFixed(2) : '',
        ].join(',')
      );
    }
  }
  return rows.join('\n');
}

export function buildMarkdownReport(packages: PackageRecord[]): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# PkgPulse Telemetry Report (${dateStr})`,
    '',
    `Tracked packages: **${packages.length}**`,
    '',
    '| Package | Ecosystem | Version | 30d Volume | Trend | Health | Advisories |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: |',
  ];

  const sorted = [...packages].sort(
    (a, b) => computePackageStats(b, 30).total30d - computePackageStats(a, 30).total30d
  );

  for (const pkg of sorted) {
    const s = computePackageStats(pkg, 30);
    const health = computePackageHealth(pkg);
    const adv = pkg.advisories?.length ?? 0;
    lines.push(
      `| \`${pkg.name}\` | ${ecosystemLabel(inferEcosystem(pkg))} | v${pkg.latestVersion} | ${formatCompact(s.total30d)} | ${formatSignedPct(s.trendPct)} | ${health.score}/100 | ${pkg.deprecated ? 'Deprecated' : adv > 0 ? `${adv} CVE` : 'Clean'} |`
    );
  }
  return lines.join('\n');
}
