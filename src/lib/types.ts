/**
 * Shared TypeScript domain types for Omniver ecosystems, registry channels,
 * daily/monthly telemetry series, health scorecards, alerts, and storage payloads.
 */

/** Supported package ecosystems tracked by Omniver. */
export type Ecosystem =
  | 'javascript'
  | 'ruby'
  | 'python'
  | 'rust'
  | 'php'
  | 'dotnet'
  | 'chocolatey'
  | 'powershell'
  | 'elixir'
  | 'linux'
  | 'packages'
  | 'docker'
  | 'vscode';

export type RegistryChannel =
  | 'npm'
  | 'jsr'
  | 'jsdelivr'
  | 'umd'
  | 'rubygems'
  | 'pypi'
  | 'cargo'
  | 'composer'
  | 'nuget'
  | 'choco'
  | 'psgallery'
  | 'hex'
  | 'aur'
  | 'flathub'
  | 'snap'
  | 'apt'
  | 'rpm'
  | 'github'
  | 'gitlab'
  | 'dockerhub'
  | 'vscode'
  | 'openvsx';

export interface DailyMetricPoint {
  date: string; // YYYY-MM-DD
  npm: number;
  jsr: number;
  jsdelivr: number;
  umd: number;
  rubygems?: number;
  pypi?: number;
  cargo?: number;
  composer?: number;
  nuget?: number;
  choco?: number;
  psgallery?: number;
  hex?: number;
  aur?: number;
  flathub?: number;
  snap?: number;
  apt?: number;
  rpm?: number;
  github?: number;
  gitlab?: number;
  dockerhub?: number;
  vscode?: number;
  openvsx?: number;
}

export interface ReleaseEntry {
  id: string;
  version: string;
  date: string; // YYYY-MM-DD
  channel: RegistryChannel;
  tag?: string;
  sizeKb?: number;
  notes?: string;
}

export interface ChannelConfig {
  npm?: string;
  jsr?: string;
  jsdelivr?: string;
  umd?: string;
  rubygems?: string;
  pypi?: string;
  cargo?: string;
  composer?: string;
  nuget?: string;
  choco?: string;
  psgallery?: string;
  hex?: string;
  aur?: string;
  flathub?: string;
  snap?: string;
  apt?: string;
  rpm?: string;
  github?: string;
  gitlab?: string;
  dockerhub?: string;
  vscode?: string;
  openvsx?: string;
}

export interface VersionBreakdownItem {
  version: string;
  hits: number;
}

export interface RepoHealth {
  stars: number;
  forks: number;
  openIssues: number;
  license?: string;
  pushedAt?: string;
  archived?: boolean;
  provider: 'github' | 'gitlab';
}

export interface SecurityAdvisory {
  id: string;
  summary: string;
  severity?: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW' | 'UNKNOWN';
  fixedIn?: string;
  url?: string;
}

export interface RepoUsageEntry {
  repoName: string;
  pinnedVersion: string;
  file?: string;
  dev?: boolean;
}

export interface BundleMetrics {
  minKb: number;
  gzipKb: number;
  dependencyCount: number;
  hasModule?: boolean;
  hasSideEffects?: boolean;
}

export interface PackageRecord {
  id: string;
  name: string;
  ecosystem?: Ecosystem;
  scope: string; // '@scope', 'ruby', 'python', 'cargo', vendor, 'nuget', 'choco', 'psgallery', or 'unscoped'
  description: string;
  homepage?: string;
  repository?: string;
  channels: ChannelConfig;
  latestVersion: string;
  unpackedSizeKb?: number;
  lifetimeDownloads?: number;
  pinned?: boolean;
  deprecated?: string;
  license?: string;
  repoHealth?: RepoHealth;
  bundleMetrics?: BundleMetrics;
  advisories?: SecurityAdvisory[];
  advisoryCheck?: { version: string; checkedAt: string };
  advisoryCheckFailed?: boolean;
  lastSyncAttemptAt?: string;
  channelHistoryAt?: Partial<Record<RegistryChannel, string>>;
  channelHistoryThrough?: Partial<Record<RegistryChannel, string>>;
  versionBreakdown?: VersionBreakdownItem[];
  usedIn?: RepoUsageEntry[];
  dailySeries: DailyMetricPoint[];
  releases: ReleaseEntry[];
  lastSyncedAt: string | null;
  syncSource: 'live' | 'snapshot' | 'manual';
  syncStatus?: Partial<Record<RegistryChannel, string>>;
  syncErrors?: Partial<Record<RegistryChannel, string>>;
}

export interface PackageStatsSummary {
  npm30d: number;
  jsr30d: number;
  jsdelivr30d: number;
  umd30d: number;
  rubygems30d: number;
  pypi30d: number;
  cargo30d: number;
  composer30d: number;
  nuget30d: number;
  choco30d: number;
  psgallery30d: number;
  hex30d?: number;
  aur30d?: number;
  flathub30d?: number;
  snap30d?: number;
  apt30d?: number;
  rpm30d?: number;
  github30d?: number;
  gitlab30d?: number;
  dockerhub30d?: number;
  vscode30d?: number;
  openvsx30d?: number;
  total30d: number;
  cdnHits30d: number;
  prev30d: number;
  trendPct: number;
  sparkline: number[];
}

export type AccentColor = 'blue' | 'indigo' | 'teal' | 'emerald' | 'amber' | 'rose';

/** Supported appearance theme modes, including system auto-detection and curated dark palettes. */
export type ThemeMode =
  | 'system'
  | 'light'
  | 'dark'
  | 'dark-led'
  | 'tokyo-night'
  | 'dracula'
  | 'nord'
  | 'catppuccin-mocha'
  | 'gruvbox-dark';

export type ChartKind = 'area' | 'line' | 'bar' | 'stackedBar';
export type CompareBreakdownKind = 'bar' | 'donut' | 'radar';

export interface AppSettings {
  theme: ThemeMode;
  lastDarkTheme?: Exclude<ThemeMode, 'system' | 'light'>;
  accentColor?: AccentColor;
  gitlabNamespace: string;
  gitlabRepo: string;
  autoSyncOnline: boolean;
  alertThresholdPct?: number;
  staleDaysThreshold?: number;
  sidebarCollapsed?: boolean;
  webhookUrl?: string;
  alertsEnabled?: boolean;
  autoSyncIntervalHours?: number;
}

export type UserRole = 'admin' | 'editor' | 'viewer';

export interface AuthSessionInfo {
  authEnabled: boolean;
  authenticated: boolean;
  username?: string;
  role?: UserRole;
}

export type ApiTransport = 'direct' | 'local-proxy' | 'cors-relay';

export interface ApiHitEvent {
  id: string;
  timestamp: string;
  date: string; // YYYY-MM-DD
  provider: string;
  host: string;
  path: string;
  method: 'GET' | 'POST';
  transport: ApiTransport;
  status: number;
  ok: boolean;
  durationMs: number;
}

export interface ApiDailyBucket {
  date: string;
  total: number;
  okCount: number;
  errCount: number;
  byProvider: Record<string, number>;
  byTransport: Record<ApiTransport, number>;
}

export interface ApiProviderStat {
  provider: string;
  hits: number;
  ok: number;
  errors: number;
  totalMs: number;
  lastStatus: number;
  lastHitAt: string;
}

export interface ApiMetricsBundle {
  totalHits: number;
  totalOk: number;
  totalErrors: number;
  recentLogs: ApiHitEvent[];
  dailyBuckets: ApiDailyBucket[];
  providerStats: Record<string, ApiProviderStat>;
}

export interface HistoryDailyRow extends DailyMetricPoint {
  key: string; // `${packageId}::${date}`
  packageId: string;
}

export interface HistoryMonthlyRow extends DailyMetricPoint {
  key: string; // `${packageId}::${month}`
  packageId: string;
  month: string; // YYYY-MM
  daysRecorded: number;
}

export interface HistoryArchiveMeta {
  packageId: string;
  earliestDate: string | null;
  latestDate: string | null;
  coldDays: number;
  totalDays: number;
  archivedMonths: number;
  npmCreatedAt?: string;
  npmBackfilledTo?: string;
  lastArchivedAt: string;
}

export interface StorageBreakdown {
  usedKb: number;
  hotKb: number;
  coldKb: number;
  packageCount: number;
  archivedDailyRows: number;
  archivedMonthlyRows: number;
}

export type StorageDriverKind = 'sqlite' | 'turso' | 'postgres' | 'indexeddb';

export interface StorageBackendInfo {
  mode: 'server' | 'indexeddb';
  driver: StorageDriverKind;
  label: string;
  persistent: boolean;
  writeProtected: boolean;
}

export interface SnapshotBundle {
  schemaVersion: 1 | 2;
  exportedAt: string;
  packages: PackageRecord[];
  archiveDaily?: HistoryDailyRow[];
  archiveMeta?: HistoryArchiveMeta[];
}


