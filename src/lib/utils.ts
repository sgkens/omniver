import type {
  DailyMetricPoint,
  Ecosystem,
  PackageRecord,
  PackageStatsSummary,
  RegistryChannel,
} from './types';

/**
 * Infers the {@link Ecosystem} for a package from its explicit `ecosystem` field or active channels.
 *
 * @param pkg - Package record or partial `{ ecosystem, channels }`.
 * @returns Resolved {@link Ecosystem}.
 */
export function inferEcosystem(pkg: Pick<PackageRecord, 'ecosystem' | 'channels'>): Ecosystem {
  if (pkg.ecosystem) return pkg.ecosystem;
  if (pkg.channels.rubygems && !pkg.channels.npm && !pkg.channels.jsr) return 'ruby';
  if (pkg.channels.pypi && !pkg.channels.npm && !pkg.channels.jsr) return 'python';
  if (pkg.channels.cargo && !pkg.channels.npm && !pkg.channels.jsr) return 'rust';
  if (pkg.channels.composer && !pkg.channels.npm && !pkg.channels.jsr) return 'php';
  if (pkg.channels.nuget && !pkg.channels.npm && !pkg.channels.jsr) return 'dotnet';
  if (pkg.channels.choco && !pkg.channels.npm && !pkg.channels.jsr) return 'chocolatey';
  if (pkg.channels.psgallery && !pkg.channels.npm && !pkg.channels.jsr) return 'powershell';
  if (pkg.channels.hex && !pkg.channels.npm && !pkg.channels.jsr) return 'elixir';
  if (pkg.channels.aur || pkg.channels.flathub || pkg.channels.snap || pkg.channels.apt || pkg.channels.rpm) return 'linux';
  if (pkg.channels.github || pkg.channels.gitlab) return 'packages';
  if (pkg.channels.dockerhub) return 'docker';
  if (pkg.channels.vscode || pkg.channels.openvsx) return 'vscode';
  return 'javascript';
}

/**
 * Returns a human-readable display label for an {@link Ecosystem}.
 *
 * @param eco - Ecosystem key.
 * @returns Display label (e.g. `'JavaScript / TS'`, `'Python (PyPI)'`).
 */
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
    case 'elixir':
      return 'Elixir (Hex)';
    case 'linux':
      return 'Linux Packages';
    case 'packages':
      return 'GitHub / GitLab';
    case 'docker':
      return 'Docker Hub';
    case 'vscode':
      return 'VS Code / Open VSX';
  }
}

/**
 * Returns the primary {@link RegistryChannel} associated with an {@link Ecosystem}.
 *
 * @param eco - Ecosystem key.
 * @returns Primary registry channel identifier.
 */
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
    case 'elixir':
      return 'hex';
    case 'linux':
      return 'flathub';
    case 'packages':
      return 'github';
    case 'docker':
      return 'dockerhub';
    case 'vscode':
      return 'vscode';
    default:
      return 'npm';
  }
}

/**
 * Indicates whether the given ecosystem supports jsDelivr/UMD CDN hit tracking.
 *
 * @param eco - Ecosystem key.
 * @returns `true` for JavaScript/TypeScript packages.
 */
export function ecosystemSupportsCdn(eco: Ecosystem): boolean {
  return eco === 'javascript';
}

/**
 * Describes how download telemetry is reported for an ecosystem (`daily` vs `cumulative` counters).
 *
 * @param eco - Ecosystem key.
 * @returns Telemetry mode and unit label.
 */
export function ecosystemTelemetryMode(
  eco: Ecosystem
): 'daily' | 'daily-snapshot' | 'cumulative' {
  if (
    eco === 'dotnet' ||
    eco === 'chocolatey' ||
    eco === 'powershell' ||
    eco === 'elixir' ||
    eco === 'linux' ||
    eco === 'packages' ||
    eco === 'docker' ||
    eco === 'vscode'
  ) {
    return 'cumulative';
  }
  if (eco === 'php') {
    return 'daily-snapshot';
  }
  return 'daily';
}

/**
 * Normalizes a {@link PackageRecord} by inferring its ecosystem, sanitizing channels/dates,
 * and sorting its daily series chronologically.
 *
 * @param pkg - Raw or partially populated package record.
 * @returns Sanitized {@link PackageRecord}.
 */
export function sanitizePackageRecord(pkg: PackageRecord): PackageRecord {
  const releases = pkg.releases.filter((release) =>
    release.notes !== 'Added to PkgPulse tracker' && release.notes !== 'Imported from project manifest'
  );
  if (releases.length !== pkg.releases.length) {
    const placeholder = pkg.releases.find((release) => release.notes === 'Imported from project manifest');
    const onlyPlaceholderDay = pkg.dailySeries.length === 1 && pkg.dailySeries[0]?.date === pkg.releases[0]?.date &&
      Object.entries(pkg.dailySeries[0]).every(([key, value]) => key === 'date' || !value);
    pkg = {
      ...pkg,
      latestVersion: placeholder?.version === pkg.latestVersion && releases.length === 0 ? '' : pkg.latestVersion,
      dailySeries: !pkg.channelHistoryAt && onlyPlaceholderDay ? [] : pkg.dailySeries,
      releases,
    };
  }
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

  if (eco === 'linux') {
    const cleanChannels = {
      aur: pkg.channels.aur || undefined,
      flathub: pkg.channels.flathub || undefined,
      snap: pkg.channels.snap || undefined,
      apt: pkg.channels.apt || undefined,
      rpm: pkg.channels.rpm || undefined,
    };
    const cleanedSeries = pkg.dailySeries.map((pt) => ({
      date: pt.date,
      npm: 0,
      jsr: 0,
      jsdelivr: 0,
      umd: 0,
      aur: Number(pt.aur ?? 0) || 0,
      flathub: Number(pt.flathub ?? 0) || 0,
      snap: Number(pt.snap ?? 0) || 0,
      apt: Number(pt.apt ?? 0) || 0,
      rpm: Number(pt.rpm ?? 0) || 0,
    }));
    return {
      ...pkg,
      ecosystem: eco,
      channels: cleanChannels,
      bundleMetrics: undefined,
      deprecated: undefined,
      dailySeries: cleanedSeries,
    };
  }

  if (eco === 'packages') {
    const cleanChannels = {
      github: pkg.channels.github || undefined,
      gitlab: pkg.channels.gitlab || undefined,
    };
    const cleanedSeries = pkg.dailySeries.map((pt) => ({
      date: pt.date,
      npm: 0,
      jsr: 0,
      jsdelivr: 0,
      umd: 0,
      github: Number(pt.github ?? 0) || 0,
      gitlab: Number(pt.gitlab ?? 0) || 0,
    }));
    return {
      ...pkg,
      ecosystem: eco,
      channels: cleanChannels,
      bundleMetrics: undefined,
      deprecated: undefined,
      dailySeries: cleanedSeries,
    };
  }

  if (eco === 'vscode') {
    const cleanChannels = {
      vscode: pkg.channels.vscode || undefined,
      openvsx: pkg.channels.openvsx || undefined,
    };
    const cleanedSeries = pkg.dailySeries.map((pt) => ({
      date: pt.date,
      npm: 0,
      jsr: 0,
      jsdelivr: 0,
      umd: 0,
      vscode: Number(pt.vscode ?? 0) || 0,
      openvsx: Number(pt.openvsx ?? 0) || 0,
    }));
    return {
      ...pkg,
      ecosystem: eco,
      channels: cleanChannels,
      bundleMetrics: undefined,
      deprecated: undefined,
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

export function channelHasHistory(pkg: PackageRecord, channel: RegistryChannel, days = 30): boolean {
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  return Boolean(pkg.channelHistoryThrough?.[channel] && pkg.channelHistoryThrough[channel] >= since) ||
    pkg.dailySeries.some((point) => point.date >= since && Number(point[channel]) > 0);
}

export function channelHistoryLabel(pkg: PackageRecord, channel: RegistryChannel): string {
  if (!pkg.channels[channel]) return 'Not linked';
  const status = pkg.syncStatus?.[channel];
  const error = pkg.syncErrors?.[channel];
  const received = pkg.channelHistoryAt?.[channel];
  if (received || channelHasHistory(pkg, channel)) {
    const age = received && formatRelativeDate(received);
    if (error || !channelHasHistory(pkg, channel)) return `Cached history${error ? ` · ${error}` : age ? ` · fetched ${age}` : ''}`;
    return age ? `History fetched ${age}` : 'Recorded history';
  }
  if (error) return error;
  if (status) return `${status} · daily history unavailable`;
  return 'Awaiting first sync';
}

export function packageIdentity(pkg: PackageRecord): string {
  const ecosystem = inferEcosystem(pkg);
  const name = pkg.name.trim().toLowerCase();
  return `${ecosystem}:${ecosystem === 'python' ? name.replace(/[-_.]+/g, '-') : name}`;
}

export function packageHasVolume(pkg: PackageRecord, days = 30): boolean {
  const ecosystem = inferEcosystem(pkg);
  return (ecosystem === 'javascript'
    ? (['npm', 'jsr', 'jsdelivr', 'umd'] as const)
    : Object.keys(pkg.channels) as RegistryChannel[]
  ).some((channel) => channelHasHistory(pkg, channel, days));
}

export function packageHasCdn(pkg: PackageRecord, days = 30): boolean {
  return channelHasHistory(pkg, 'jsdelivr', days) || channelHasHistory(pkg, 'umd', days);
}

/**
 * Extracts a grouping scope from a package name (e.g. `@scope` for npm/JSR, `vendor` for Composer).
 *
 * @param pkgName - Package name or slug.
 * @param ecosystem - Ecosystem context (defaults to `'javascript'`).
 * @returns Scope string.
 */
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
  if (ecosystem === 'elixir') return 'hex';
  if (ecosystem === 'linux') return 'linux';
  if (ecosystem === 'packages') return 'packages';
  if (ecosystem === 'docker') return 'dockerhub';
  if (ecosystem === 'vscode') return 'vscode';
  if (trimmed.startsWith('@') && trimmed.includes('/')) {
    return trimmed.split('/')[0];
  }
  return 'unscoped';
}

/**
 * Formats an integer or numeric value using `en-US` locale separators.
 *
 * @param value - Numeric value to format.
 * @returns Locale-formatted number string.
 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('en-US').format(Math.round(value));
}

/**
 * Formats a number in compact notation (`K`, `M`, `B`).
 *
 * @param value - Numeric value to format.
 * @returns Compact human-readable string.
 */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

/**
 * Formats a percentage delta with an explicit `+` sign for non-negative values.
 *
 * @param value - Percentage change value.
 * @returns Formatted percentage string (e.g. `'+12.4%'`).
 */
export function formatSignedPct(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0.0%';
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(1)}%`;
}

/**
 * Returns an accessible CSS color string whose green saturation/vibrancy
 * increases smoothly as positive growth percentage climbs.
 */
/**
 * Returns a Tailwind text color class for a percentage trend value in light or dark mode.
 *
 * @param trendPct - Percentage trend value.
 * @param dark - Whether dark mode is active.
 * @returns Tailwind color utility class.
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

/**
 * Formats an ISO timestamp or date string as a short relative label (`Today`, `3d ago`, etc.).
 *
 * @param isoOrDate - ISO date/timestamp string or `null`.
 * @returns Relative time label, or `'Never'`.
 */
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

/**
 * Sums all registry and CDN channel download counts for a single {@link DailyMetricPoint}.
 *
 * @param pt - Daily metric data point.
 * @returns Total downloads/hits across all channels on that date.
 */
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
    (pt.psgallery || 0) +
    (pt.hex || 0) +
    (pt.aur || 0) +
    (pt.flathub || 0) +
    (pt.snap || 0) +
    (pt.apt || 0) +
    (pt.rpm || 0) +
    (pt.github || 0) +
    (pt.gitlab || 0) +
    (pt.dockerhub || 0) +
    (pt.vscode || 0) +
    (pt.openvsx || 0)
  );
}

export interface MonthlyMetricPoint extends DailyMetricPoint {
  month: string; // YYYY-MM
  label: string; // e.g. 'Dec 2026'
  total: number;
  momPct: number | null;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats a `YYYY-MM` key into a short human-readable month label (e.g. `'Jan 2026'`).
 *
 * @param ym - Year-month string (`YYYY-MM`).
 * @returns Formatted month label.
 */
export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Number(m) - 1;
  if (!y || idx < 0 || idx > 11) return ym;
  return `${MONTH_NAMES[idx]} ${y}`;
}

/**
 * Aggregates daily metric points into chronological monthly rollups with MoM % delta.
 *
 * @param series - Daily metric points.
 * @param maxMonths - Optional cap on returned trailing months.
 * @returns Array of {@link MonthlyMetricPoint} items.
 */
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

/**
 * Computes summary download, CDN, trend, and peak statistics for a package over `windowDays`.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @param windowDays - Rolling comparison window in days (defaults to `30`).
 * @returns Computed {@link PackageStatsSummary}.
 */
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
  let hex30d = 0;
  let aur30d = 0;
  let flathub30d = 0;
  let snap30d = 0;
  let apt30d = 0;
  let rpm30d = 0;
  let github30d = 0;
  let gitlab30d = 0;
  let dockerhub30d = 0;
  let vscode30d = 0;
  let openvsx30d = 0;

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
    hex30d += pt.hex || 0;
    aur30d += pt.aur || 0;
    flathub30d += pt.flathub || 0;
    snap30d += pt.snap || 0;
    apt30d += pt.apt || 0;
    rpm30d += pt.rpm || 0;
    github30d += pt.github || 0;
    gitlab30d += pt.gitlab || 0;
    dockerhub30d += pt.dockerhub || 0;
    vscode30d += pt.vscode || 0;
    openvsx30d += pt.openvsx || 0;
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
    psgallery30d +
    hex30d +
    aur30d +
    flathub30d +
    snap30d +
    apt30d +
    rpm30d +
    github30d +
    gitlab30d +
    dockerhub30d +
    vscode30d +
    openvsx30d;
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
    hex30d,
    aur30d,
    flathub30d,
    snap30d,
    apt30d,
    rpm30d,
    github30d,
    gitlab30d,
    dockerhub30d,
    vscode30d,
    openvsx30d,
    total30d,
    cdnHits30d,
    prev30d,
    trendPct,
    sparkline,
  };
}

/** Number of trailing days kept in the hot `PackageRecord.dailySeries` array. */
export const HOT_WINDOW_DAYS = 365;

/**
 * Merges incoming daily metric points into an existing series without truncating to {@link HOT_WINDOW_DAYS}.
 *
 * @param existing - Existing daily series.
 * @param incoming - Incoming daily points to merge.
 * @returns Sorted, deduplicated daily series.
 */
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

/**
 * Splits a full daily series into hot (latest `hotDays`) and cold (older) partitions.
 *
 * @param fullSeries - Complete sorted daily series.
 * @param hotDays - Number of trailing days to keep hot.
 * @returns `{ hot, cold }` partitioned arrays.
 */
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

/**
 * Merges incoming daily points into an existing series and retains only the latest {@link HOT_WINDOW_DAYS}.
 *
 * @param existing - Existing daily series.
 * @param incoming - Incoming daily points.
 * @returns Hot daily series capped at {@link HOT_WINDOW_DAYS}.
 */
export function mergeDailySeries(
  existing: DailyMetricPoint[],
  incoming: Map<string, Partial<DailyMetricPoint>>
): DailyMetricPoint[] {
  return mergeDailySeriesFull(existing, incoming).slice(-HOT_WINDOW_DAYS);
}

/**
 * Downsamples a dense daily series to at most `maxPoints` buckets by summing adjacent days.
 *
 * @param series - Input daily series.
 * @param maxPoints - Maximum number of output points.
 * @returns Downsampled daily series.
 */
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

/**
 * Returns a human-readable label for a {@link RegistryChannel}.
 *
 * @param channel - Registry channel key.
 * @returns Display label.
 */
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
    case 'hex':
      return 'Hex.pm';
    case 'aur':
      return 'Arch AUR';
    case 'flathub':
      return 'Flathub';
    case 'snap':
      return 'Snapcraft';
    case 'apt':
      return 'Debian / APT';
    case 'rpm':
      return 'Fedora / RPM';
    case 'github':
      return 'GitHub Packages';
    case 'gitlab':
      return 'GitLab Packages';
    case 'dockerhub':
      return 'Docker Hub';
    case 'vscode':
      return 'VS Code Marketplace';
    case 'openvsx':
      return 'Open VSX';
  }
}

/**
 * Converts a package name into a URL/ID-safe lowercase slug.
 *
 * @param name - Raw package name.
 * @returns Normalized slug string.
 */
export function slugId(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9@/_-]+/g, '-');
}

/**
 * Validates that an external URL uses `http:` or `https:` to prevent unsafe `javascript:` links.
 *
 * @param url - Candidate external URL.
 * @returns Normalized URL string, or `undefined` if invalid or unsafe.
 */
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

/**
 * Computes a 0–100 {@link PackageHealthBreakdown} score across momentum, activity,
 * footprint/documentation, and security advisories.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @param stats - Precomputed {@link PackageStatsSummary}.
 * @returns Detailed health score breakdown.
 */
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
  const checked = pkg.advisoryCheck?.version === pkg.latestVersion;
  let securityScore = checked ? 25 : 0;
  let securityDetail = checked
    ? `No OSV advisories found for v${pkg.latestVersion}${pkg.advisoryCheckFailed ? ' · last check failed' : ''}`
    : pkg.advisoryCheckFailed ? 'Advisory check failed' : 'Advisories not checked';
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

/**
 * Serializes a package's daily series into a CSV string.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @param overrideSeries - Optional merged hot+cold daily series to export instead of `pkg.dailySeries`.
 * @returns CSV document string.
 */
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

/**
 * Serializes monthly rollup metrics into a CSV string.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @param monthly - Monthly rollup points.
 * @returns CSV document string.
 */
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

/**
 * Generates a Markdown summary report table for a list of tracked packages.
 *
 * @param packages - Tracked {@link PackageRecord} list.
 * @returns Markdown report string.
 */
export function buildMarkdownReport(packages: PackageRecord[]): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# Omniver Telemetry Report (${dateStr})`,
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
      `| \`${pkg.name}\` | ${ecosystemLabel(inferEcosystem(pkg))} | ${pkg.latestVersion ? `v${pkg.latestVersion}` : 'Unknown'} | ${formatCompact(s.total30d)} | ${formatSignedPct(s.trendPct)} | ${health.score}/100 | ${pkg.deprecated ? 'Deprecated' : adv > 0 ? `${adv} CVE` : pkg.advisoryCheck?.version === pkg.latestVersion ? 'None found' : 'Not checked'} |`
    );
  }
  return lines.join('\n');
}

const REGISTRY_TEXT_COLORS: Record<string, string> = {
  npm: 'text-rose-600 dark:text-rose-400',
  jsr: 'text-amber-600 dark:text-amber-400',
  jsdelivr: 'text-orange-600 dark:text-orange-400',
  umd: 'text-sky-600 dark:text-sky-400',
  rubygems: 'text-red-600 dark:text-red-400',
  ruby: 'text-red-600 dark:text-red-400',
  pypi: 'text-blue-600 dark:text-blue-400',
  python: 'text-blue-600 dark:text-blue-400',
  cargo: 'text-orange-600 dark:text-orange-400',
  rust: 'text-orange-600 dark:text-orange-400',
  composer: 'text-indigo-600 dark:text-indigo-400',
  php: 'text-indigo-600 dark:text-indigo-400',
  nuget: 'text-sky-700 dark:text-sky-400',
  dotnet: 'text-sky-700 dark:text-sky-400',
  choco: 'text-cyan-600 dark:text-cyan-400',
  chocolatey: 'text-cyan-600 dark:text-cyan-400',
  psgallery: 'text-blue-700 dark:text-blue-400',
  powershell: 'text-blue-700 dark:text-blue-400',
  hex: 'text-purple-600 dark:text-purple-400',
  elixir: 'text-purple-600 dark:text-purple-400',
  aur: 'text-cyan-700 dark:text-cyan-400',
  flathub: 'text-emerald-600 dark:text-emerald-400',
  snap: 'text-teal-600 dark:text-teal-400',
  apt: 'text-rose-700 dark:text-rose-400',
  rpm: 'text-blue-600 dark:text-blue-400',
  linux: 'text-emerald-600 dark:text-emerald-400',
  github: 'text-violet-600 dark:text-violet-400',
  gitlab: 'text-orange-600 dark:text-orange-400',
  packages: 'text-violet-600 dark:text-violet-400',
  dockerhub: 'text-sky-600 dark:text-sky-400',
  docker: 'text-sky-600 dark:text-sky-400',
  vscode: 'text-blue-600 dark:text-blue-400',
  openvsx: 'text-purple-600 dark:text-purple-400',
};

const REGISTRY_BADGE_COLORS: Record<string, string> = {
  npm: 'border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300',
  jsr: 'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300',
  jsdelivr: 'border-orange-200/80 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300',
  umd: 'border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300',
  rubygems: 'border-red-200/80 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300',
  pypi: 'border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300',
  cargo: 'border-orange-200/80 bg-orange-50 text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300',
  composer: 'border-indigo-200/80 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300',
  nuget: 'border-sky-200/80 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300',
  choco: 'border-cyan-200/80 bg-cyan-50 text-cyan-700 dark:border-cyan-900/60 dark:bg-cyan-950/40 dark:text-cyan-300',
  psgallery: 'border-blue-200/80 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300',
  hex: 'border-purple-200/80 bg-purple-50 text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300',
  aur: 'border-cyan-200/80 bg-cyan-50 text-cyan-800 dark:border-cyan-900/60 dark:bg-cyan-950/40 dark:text-cyan-300',
  flathub: 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300',
  snap: 'border-teal-200/80 bg-teal-50 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300',
  apt: 'border-rose-200/80 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300',
  rpm: 'border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300',
  github: 'border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/40 dark:text-violet-300',
  gitlab: 'border-orange-200/80 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300',
  dockerhub: 'border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300',
  vscode: 'border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300',
  openvsx: 'border-purple-200/80 bg-purple-50 text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300',
};

/**
 * Returns the CSS color utility class for a registry or scope key.
 *
 * @param key - Registry channel or scope key.
 * @returns CSS class string.
 */
export function registryColorClass(key: string): string {
  return REGISTRY_TEXT_COLORS[key] ?? 'text-slate-900 dark:text-slate-100';
}

/**
 * Returns the CSS badge styling class for a registry or scope key.
 *
 * @param key - Registry channel or scope key.
 * @returns CSS badge class string.
 */
export function registryBadgeClass(key: string): string {
  return (
    REGISTRY_BADGE_COLORS[key] ??
    'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
  );
}

/**
 * Escapes HTML special characters and converts Markdown text (headings, lists, code blocks,
 * inline code, bold, italic, and safe `http(s)` links) into sanitized HTML for inline rendering.
 *
 * @param markdown - Raw Markdown release notes or changelog text.
 * @returns Sanitized HTML string.
 */
export function renderSafeMarkdown(markdown: string): string {
  const escaped = markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const blocks: string[] = [];
  const withCodeBlocks = escaped.replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code) => {
    const idx = blocks.length;
    blocks.push(
      `<pre class="my-2 overflow-x-auto rounded border border-slate-200 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-100 dark:border-slate-800"><code>${code.trimEnd()}</code></pre>`
    );
    return `@@CODEBLOCK_${idx}@@`;
  });

  const formatInline = (line: string): string =>
    line
      .replace(/`([^`]+)`/g, '<code class="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-800 dark:text-slate-200">$1</code>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="text-[var(--accent-text)] underline">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-slate-900 dark:text-slate-100">$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  const lines = withCodeBlocks.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }
    if (trimmed.startsWith('@@CODEBLOCK_') && trimmed.endsWith('@@')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const idx = Number(trimmed.slice(12, -2));
      out.push(blocks[idx] ?? '');
      continue;
    }
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? 'mt-2 mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100'
          : 'mt-2 mb-1 text-xs font-semibold text-slate-900 dark:text-slate-100';
      out.push(`<h${level} class="${cls}">${formatInline(headingMatch[2])}</h${level}>`);
      continue;
    }
    const listMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (listMatch) {
      if (!inList) {
        out.push('<ul class="my-1.5 list-disc space-y-1 pl-4">');
        inList = true;
      }
      out.push(`<li>${formatInline(listMatch[1])}</li>`);
      continue;
    }
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    out.push(`<p class="my-1 leading-relaxed">${formatInline(trimmed)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

/**
 * Resolves the canonical remote registry web URL for a package's primary channel.
 *
 * @param pkg - Target {@link PackageRecord}.
 * @returns `{ channel, label, url }` or `null` if no registry URL can be built.
 */
export function packageRegistryUrl(
  pkg: Pick<PackageRecord, 'ecosystem' | 'channels' | 'name'>
): { channel: RegistryChannel; label: string; url: string } | null {
  const eco = inferEcosystem(pkg);
  const ch = primaryChannelForEcosystem(eco);
  const slug = pkg.channels[ch] || pkg.name;
  if (!slug) return null;

  let url: string | null = null;
  switch (ch) {
    case 'npm':
      url = `https://www.npmjs.com/package/${slug}`;
      break;
    case 'jsr':
      url = `https://jsr.io/${slug}`;
      break;
    case 'rubygems':
      url = `https://rubygems.org/gems/${encodeURIComponent(slug)}`;
      break;
    case 'pypi':
      url = `https://pypi.org/project/${encodeURIComponent(slug)}/`;
      break;
    case 'cargo':
      url = `https://crates.io/crates/${encodeURIComponent(slug)}`;
      break;
    case 'composer':
      url = `https://packagist.org/packages/${slug}`;
      break;
    case 'nuget':
      url = `https://www.nuget.org/packages/${encodeURIComponent(slug)}`;
      break;
    case 'choco':
      url = `https://community.chocolatey.org/packages/${encodeURIComponent(slug)}`;
      break;
    case 'psgallery':
      url = `https://www.powershellgallery.com/packages/${encodeURIComponent(slug)}`;
      break;
    case 'hex':
      url = `https://hex.pm/packages/${encodeURIComponent(slug)}`;
      break;
    case 'flathub':
      url = `https://flathub.org/apps/${encodeURIComponent(slug)}`;
      break;
    case 'aur':
      url = `https://aur.archlinux.org/packages/${encodeURIComponent(slug)}`;
      break;
    case 'snap':
      url = `https://snapcraft.io/${encodeURIComponent(slug)}`;
      break;
    case 'dockerhub':
      url = slug.includes('/')
        ? `https://hub.docker.com/r/${slug}`
        : `https://hub.docker.com/_/${slug}`;
      break;
    case 'vscode':
      url = `https://marketplace.visualstudio.com/items?itemName=${encodeURIComponent(slug)}`;
      break;
    case 'openvsx':
      url = `https://open-vsx.org/extension/${slug.replace('.', '/')}`;
      break;
    case 'github':
      url = `https://github.com/${slug.replace(/^gh\//, '')}`;
      break;
    case 'gitlab':
      url = `https://gitlab.com/${slug}`;
      break;
    default:
      break;
  }
  return url ? { channel: ch, label: channelLabel(ch), url } : null;
}

/**
 * Infers a repository changelog/releases URL for GitHub or GitLab repositories.
 *
 * @param repository - Package repository URL.
 * @returns Releases/changelog URL, or `null` if unavailable.
 */
export function changelogUrlForPackage(repository?: string | null): string | null {
  const clean = safeExternalUrl(repository);
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    const trimmedPath = parsed.pathname.replace(/\/+$/, '');
    if (host === 'github.com') return `${parsed.origin}${trimmedPath}/releases`;
    if (host === 'gitlab.com') return `${parsed.origin}${trimmedPath}/-/releases`;
  } catch {
    // ignore
  }
  return null;
}

export function downloadFile(filename: string, content: string, mime: string) {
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
