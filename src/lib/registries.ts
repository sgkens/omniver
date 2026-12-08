import { recordApiHit } from './apiMetrics.ts';
import { getPackageArchiveMeta, upsertPackageArchive } from './historyArchive.ts';
import type {
  RepoHealth,
  SecurityAdvisory,
  BundleMetrics,
  VersionBreakdownItem,
  DailyMetricPoint,
  Ecosystem,
  HistoryArchiveMeta,
  PackageRecord,
  RegistryChannel,
  ReleaseEntry,
} from './types';
import {
  inferEcosystem,
  parseScope,
  primaryChannelForEcosystem,
  sanitizePackageRecord,
  slugId,
} from './utils.ts';

interface NpmDownloadRangeResponse {
  downloads?: Array<{ day: string; downloads: number }>;
}

interface NpmRegistryResponse {
  description?: string;
  homepage?: string;
  license?: string | { type?: string };
  repository?: { url?: string } | string;
  'dist-tags'?: Record<string, string>;
  time?: Record<string, string>;
  versions?: Record<
    string,
    {
      deprecated?: string;
      license?: string | { type?: string };
      dist?: { unpackedSize?: number };
    }
  >;
}

interface JsDelivrStatsResponse {
  hits?: {
    total?: number;
    dates?: Record<string, number>;
  };
}

interface JsDelivrVersionStatsEntry {
  type?: string;
  version?: string;
  hits?: {
    total?: number;
    dates?: Record<string, number>;
  };
}

interface JsDelivrFileEntry {
  name: string;
  hits?: { total?: number; dates?: Record<string, number> };
}

interface JsrMetaResponse {
  latest?: string;
  versions?: Record<string, { createdAt?: string; yanked?: boolean }>;
}

interface JsrApiPackageResponse {
  scope?: string;
  name?: string;
  description?: string;
  latestVersion?: string;
  githubRepository?: { owner?: string; name?: string } | null;
}

interface JsrScopeListResponse {
  items?: JsrApiPackageResponse[];
}

interface JsrDownloadsResponse {
  total?: Array<{
    timeBucket?: string;
    kind?: string;
    count?: number;
  }>;
}

interface NpmSearchResponse {
  objects?: Array<{
    package?: {
      name?: string;
      version?: string;
      description?: string;
      links?: { homepage?: string; repository?: string };
    };
  }>;
}

interface RubyGemResponse {
  name?: string;
  version?: string;
  downloads?: number;
  version_downloads?: number;
  info?: string;
  licenses?: string[];
  homepage_uri?: string;
  source_code_uri?: string;
  project_uri?: string;
}

interface RubyGemVersionEntry {
  number?: string;
  created_at?: string;
  downloads_count?: number;
}

interface BestGemsDailyPoint {
  date?: string;
  daily_downloads?: number;
  total_downloads?: number;
}

interface PyPiPackageResponse {
  info?: {
    name?: string;
    version?: string;
    summary?: string;
    license?: string;
    home_page?: string;
    project_url?: string;
    project_urls?: Record<string, string>;
  };
  releases?: Record<
    string,
    Array<{
      upload_time_iso_8601?: string;
      size?: number;
    }>
  >;
}

interface PyPiStatsOverallResponse {
  data?: Array<{
    category?: string;
    date?: string;
    downloads?: number;
  }>;
}

interface CratesIoCrateResponse {
  crate?: {
    id?: string;
    name?: string;
    description?: string;
    homepage?: string;
    repository?: string;
    max_version?: string;
    max_stable_version?: string;
    downloads?: number;
    recent_downloads?: number;
  };
  versions?: Array<{
    num?: string;
    created_at?: string;
    downloads?: number;
    crate_size?: number;
    yanked?: boolean;
  }>;
}

interface CratesIoSearchResponse {
  crates?: Array<{
    id?: string;
    name?: string;
    description?: string;
    homepage?: string;
    repository?: string;
    max_version?: string;
    max_stable_version?: string;
  }>;
}

interface CratesIoDownloadsResponse {
  version_downloads?: Array<{ date?: string; downloads?: number }>;
  meta?: {
    extra_downloads?: Array<{ date?: string; downloads?: number }>;
  };
}

interface PackagistPackageResponse {
  package?: {
    name?: string;
    description?: string;
    repository?: string;
    downloads?: {
      total?: number;
      monthly?: number;
      daily?: number;
    };
    versions?: Record<
      string,
      {
        version?: string;
        time?: string;
        homepage?: string;
        license?: string | string[];
        source?: { url?: string };
      }
    >;
  };
}

interface PackagistSearchResponse {
  results?: Array<{
    name?: string;
    description?: string;
    url?: string;
    repository?: string;
    downloads?: number;
  }>;
}

interface NuGetSearchResponse {
  data?: Array<{
    id?: string;
    version?: string;
    description?: string;
    summary?: string;
    projectUrl?: string;
    totalDownloads?: number;
    versions?: Array<{ version?: string; downloads?: number }>;
  }>;
}

interface NuGetRegistrationEntry {
  catalogEntry?: {
    version?: string;
    published?: string;
    description?: string;
    projectUrl?: string;
    packageSize?: number;
  };
}

interface NuGetRegistrationIndex {
  items?: Array<{
    '@id'?: string;
    items?: NuGetRegistrationEntry[];
  }>;
}

interface ODataPackageEntry {
  id: string;
  version: string;
  description?: string;
  homepage?: string;
  repository?: string;
  downloadCount?: number;
  versionDownloadCount?: number;
  sizeKb?: number;
  published?: string;
  isLatest?: boolean;
}

export interface DiscoveredPackage {
  name: string;
  ecosystem: Ecosystem;
  scope: string;
  version: string;
  description: string;
  source: RegistryChannel;
  homepage?: string;
  repository?: string;
}

export interface PackageLookupResult {
  found: boolean;
  latestVersion?: string;
  description?: string;
  homepage?: string;
  repository?: string;
  hasNpm: boolean;
  hasJsr: boolean;
  hasJsdelivr: boolean;
  hasUmd: boolean;
  hasRubygems: boolean;
  hasPypi: boolean;
  hasCargo: boolean;
  hasComposer: boolean;
  hasNuget: boolean;
  hasChoco: boolean;
  hasPsgallery: boolean;
}

interface NpmLatestResponse {
  version?: string;
  description?: string;
  homepage?: string;
  repository?: { url?: string } | string;
  unpkg?: string;
  jsdelivr?: string;
  browser?: unknown;
}

interface JsDelivrPackageResponse {
  tags?: { latest?: string };
  versions?: Array<string | { version?: string }>;
}

function cleanRepoUrl(repo?: { url?: string } | string): string | undefined {
  if (!repo) return undefined;
  const raw = typeof repo === 'string' ? repo : repo.url;
  if (!raw) return undefined;
  return raw.replace(/^git\+/, '').replace(/\.git$/, '');
}

function inferRepoFromHomepage(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean);
    if ((host === 'github.com' || host === 'gitlab.com') && parts.length >= 2) {
      return `https://${host}/${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    }
  } catch {
    // ignore invalid URL
  }
  return undefined;
}

function parseJsDelivrTarget(raw: string): { type: 'npm' | 'gh'; target: string } {
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (trimmed.startsWith('gh/')) {
    return { type: 'gh', target: trimmed.slice(3).replace(/^\/+/, '') };
  }
  if (trimmed.startsWith('npm/')) {
    return { type: 'npm', target: trimmed.slice(4).replace(/^\/+/, '') };
  }
  return { type: 'npm', target: trimmed };
}

function extractJsDelivrLatestVersion(meta: JsDelivrPackageResponse | null): string | undefined {
  if (!meta) return undefined;
  if (meta.tags?.latest) return meta.tags.latest;
  const first = meta.versions?.[0];
  if (!first) return undefined;
  return typeof first === 'string' ? first : first.version;
}

function normalizeJsScopeInput(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (t.startsWith('@') || t.startsWith('gh/') || t.startsWith('npm/') || !t.includes('/')) {
    return t;
  }
  return `@${t}`;
}

function fromJsrNpmCompat(slug: string): string | null {
  const t = slug.trim();
  if (!t.startsWith('@jsr/') || !t.includes('__')) return null;
  const rest = t.slice(5);
  const idx = rest.indexOf('__');
  if (idx <= 0) return null;
  return `@${rest.slice(0, idx)}/${rest.slice(idx + 2)}`;
}

function toJsrNpmCompat(jsrSlug: string): string | null {
  const trimmed = normalizeJsScopeInput(jsrSlug);
  if (!trimmed.startsWith('@') || !trimmed.includes('/')) return null;
  const [scope, name] = trimmed.slice(1).split('/');
  if (!scope || !name) return null;
  return `@jsr/${scope}__${name}`;
}

const CORS_BLOCKED_HOSTS = new Set<string>([
  'community.chocolatey.org',
  'www.powershellgallery.com',
  'bestgems.org',
  'pypistats.org',
  'bundlephobia.com',
]);

let localProxyAvailable: boolean | null = null;

function requiresBrowserProxy(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (CORS_BLOCKED_HOSTS.has(host)) return true;
    if (host === 'rubygems.org' && !parsed.pathname.startsWith('/api/v1/gems/')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function buildServerAuthHeaders(url: string, baseHeaders: Record<string, string>): Record<string, string> {
  if (typeof window !== 'undefined') return baseHeaders;
  const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (!nodeEnv) return baseHeaders;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const ghToken = (nodeEnv.GITHUB_TOKEN || '').trim();
    if (host === 'api.github.com' && ghToken && !baseHeaders.Authorization) {
      return { ...baseHeaders, Authorization: `Bearer ${ghToken}` };
    }
    const glToken = (nodeEnv.GITLAB_TOKEN || '').trim();
    if (host === 'gitlab.com' && glToken && !baseHeaders['PRIVATE-TOKEN']) {
      return { ...baseHeaders, 'PRIVATE-TOKEN': glToken };
    }
  } catch {
    // ignore malformed URL
  }
  return baseHeaders;
}

async function fetchSingleAttempt(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Response | null> {
  const reqHeaders = buildServerAuthHeaders(url, headers);
  const maxAttempts = 3;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: reqHeaders });
      clearTimeout(timer);
      if ((res.status === 429 || res.status === 503) && attempt < maxAttempts - 1) {
        const retryAfterRaw = res.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const backoffMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(8000, retryAfterSec * 1000)
            : Math.min(4000, 400 * 2 ** attempt + Math.floor(Math.random() * 250));
        await sleepMs(backoffMs);
        continue;
      }
      return res;
    } catch {
      clearTimeout(timer);
      if (attempt < maxAttempts - 1) {
        await sleepMs(250 * (attempt + 1));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function fetchWithFallback(
  url: string,
  acceptHeader = 'application/json, */*',
  timeoutMs = 8000
): Promise<Response | null> {
  const isBrowser = typeof window !== 'undefined';

  if (!isBrowser) {
    return fetchSingleAttempt(
      url,
      {
        Accept: acceptHeader,
        'User-Agent': 'PkgPulse/1.0 (+https://pkgpulse.app)',
      },
      timeoutMs
    );
  }

  const startedAt = performance.now();
  const basePath =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const proxyPaths =
    normalizedBase !== '/'
      ? [`/api/proxy?url=${encodeURIComponent(url)}`, `${normalizedBase}api/proxy?url=${encodeURIComponent(url)}`]
      : [`/api/proxy?url=${encodeURIComponent(url)}`];

  const tryLocalProxy = async (): Promise<Response | null> => {
    if (localProxyAvailable === false) return null;
    let sawMissing = false;
    for (const proxyUrl of proxyPaths) {
      const res = await fetchSingleAttempt(proxyUrl, { Accept: acceptHeader }, timeoutMs);
      if (!res) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 404 || contentType.includes('text/html')) {
        sawMissing = true;
        continue;
      }
      localProxyAvailable = true;
      return res;
    }
    if (sawMissing) {
      localProxyAvailable = false;
    }
    return null;
  };

  const tryPublicCorsRelay = async (): Promise<Response | null> => {
    const relays = [
      `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    ];
    for (const relayUrl of relays) {
      const res = await fetchSingleAttempt(relayUrl, { Accept: acceptHeader }, timeoutMs);
      if (res?.ok) return res;
    }
    return null;
  };

  if (requiresBrowserProxy(url)) {
    const proxied = await tryLocalProxy();
    if (proxied) {
      recordApiHit({
        url,
        method: 'GET',
        transport: 'local-proxy',
        status: proxied.status,
        durationMs: performance.now() - startedAt,
      });
      return proxied;
    }
    const relayed = await tryPublicCorsRelay();
    recordApiHit({
      url,
      method: 'GET',
      transport: 'cors-relay',
      status: relayed?.status ?? 0,
      durationMs: performance.now() - startedAt,
    });
    return relayed;
  }

  const direct = await fetchSingleAttempt(url, { Accept: acceptHeader }, timeoutMs);
  if (direct) {
    if (direct.ok || direct.status === 404 || direct.status === 400) {
      recordApiHit({
        url,
        method: 'GET',
        transport: 'direct',
        status: direct.status,
        durationMs: performance.now() - startedAt,
      });
      return direct;
    }
  }

  const fallbackProxied = await tryLocalProxy();
  if (fallbackProxied) {
    recordApiHit({
      url,
      method: 'GET',
      transport: 'local-proxy',
      status: fallbackProxied.status,
      durationMs: performance.now() - startedAt,
    });
    return fallbackProxied;
  }

  recordApiHit({
    url,
    method: 'GET',
    transport: 'direct',
    status: direct?.status ?? 0,
    durationMs: performance.now() - startedAt,
  });
  return direct;
}

interface FetchDiagnosticResult<T> {
  data: T | null;
  status: number;
  error?: string;
}

async function fetchJsonDiagnostic<T>(
  url: string,
  timeoutMs = 8000
): Promise<FetchDiagnosticResult<T>> {
  try {
    const res = await fetchWithFallback(url, 'application/json', timeoutMs);
    if (!res) return { data: null, status: 0, error: 'Network error or timeout' };
    if (!res.ok) {
      const label =
        res.status === 429
          ? 'Rate limited (429)'
          : res.status >= 500
            ? `Upstream HTTP ${res.status}`
            : `HTTP ${res.status}`;
      return { data: null, status: res.status, error: label };
    }
    return { data: (await res.json()) as T, status: res.status };
  } catch {
    return { data: null, status: 0, error: 'Invalid JSON or timeout' };
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const res = await fetchJsonDiagnostic<T>(url, timeoutMs);
  return res.data;
}

async function postJsonWithFallback<T>(
  url: string,
  payload: unknown,
  timeoutMs = 7000
): Promise<T | null> {
  const isBrowser = typeof window !== 'undefined';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = isBrowser ? performance.now() : 0;
  try {
    if (!isBrowser) {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'PkgPulse/1.0 (+https://pkgpulse.app)',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    }

    // Direct POST (api.osv.dev supports browser CORS) with /api/proxy POST fallback
    try {
      const direct = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (direct.ok) {
        recordApiHit({
          url,
          method: 'POST',
          transport: 'direct',
          status: direct.status,
          durationMs: performance.now() - startedAt,
        });
        return (await direct.json()) as T;
      }
    } catch {
      // fall through to proxy
    }

    if (localProxyAvailable !== false) {
      const basePath =
        typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
          ? import.meta.env.BASE_URL
          : '/';
      const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
      const proxyUrl =
        normalizedBase !== '/'
          ? `${normalizedBase}api/proxy?url=${encodeURIComponent(url)}`
          : `/api/proxy?url=${encodeURIComponent(url)}`;
      const proxied = await fetch(proxyUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const ct = (proxied.headers.get('content-type') || '').toLowerCase();
      const isHtmlFallback = ct.includes('text/html');
      if (proxied.status === 404 || isHtmlFallback) {
        localProxyAvailable = false;
      }
      recordApiHit({
        url,
        method: 'POST',
        transport: 'local-proxy',
        status: isHtmlFallback ? 404 : proxied.status,
        durationMs: performance.now() - startedAt,
      });
      if (proxied.ok && !isHtmlFallback) return (await proxied.json()) as T;
      return null;
    }

    recordApiHit({
      url,
      method: 'POST',
      transport: 'direct',
      status: 0,
      durationMs: performance.now() - startedAt,
    });
    return null;
  } catch {
    if (isBrowser) {
      recordApiHit({
        url,
        method: 'POST',
        transport: 'direct',
        status: 0,
        durationMs: performance.now() - startedAt,
      });
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function osvEcosystemForPkg(eco: Ecosystem): string | null {
  switch (eco) {
    case 'javascript':
      return 'npm';
    case 'python':
      return 'PyPI';
    case 'ruby':
      return 'RubyGems';
    case 'rust':
      return 'crates.io';
    case 'php':
      return 'Packagist';
    case 'dotnet':
      return 'NuGet';
    default:
      return null;
  }
}

interface OsvVulnRaw {
  id?: string;
  summary?: string;
  details?: string;
  database_specific?: { severity?: string };
  severity?: Array<{ type?: string; score?: string }>;
  affected?: Array<{
    ranges?: Array<{
      events?: Array<{ fixed?: string }>;
    }>;
  }>;
  references?: Array<{ url?: string }>;
}

function mapOsvSeverity(v: OsvVulnRaw): SecurityAdvisory['severity'] {
  const dbSev = v.database_specific?.severity?.toUpperCase();
  if (dbSev === 'CRITICAL' || dbSev === 'HIGH' || dbSev === 'MODERATE' || dbSev === 'LOW') {
    return dbSev;
  }
  if (dbSev === 'MEDIUM') return 'MODERATE';
  return 'UNKNOWN';
}

function getXmlTagText(parent: Element, localName: string): string | undefined {
  const byNs = parent.getElementsByTagNameNS('*', localName);
  if (byNs.length > 0 && byNs[0]?.textContent) {
    return byNs[0].textContent.trim();
  }
  const byTag = parent.getElementsByTagName(`d:${localName}`);
  if (byTag.length > 0 && byTag[0]?.textContent) {
    return byTag[0].textContent.trim();
  }
  const plain = parent.getElementsByTagName(localName);
  if (plain.length > 0 && plain[0]?.textContent) {
    return plain[0].textContent.trim();
  }
  return undefined;
}

function getDirectAtomChildText(parent: Element, localName: string): string | undefined {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child && child.localName === localName && child.textContent?.trim()) {
      return child.textContent.trim();
    }
  }
  return undefined;
}

function sanitizeODataXmlFeed(rawXml: string): string {
  const trimmed = rawXml.trim();
  if (!trimmed.startsWith('<')) return trimmed;
  // Chocolatey OData v2 Search() occasionally emits an unclosed `<link rel="next"><m:error>...`
  // footer after valid `<entry>` nodes; trim after the last complete `</entry>` and close `</feed>`.
  if (trimmed.includes('<entry>') || trimmed.includes('<entry ')) {
    const lastEntryEnd = trimmed.lastIndexOf('</entry>');
    if (lastEntryEnd >= 0 && !trimmed.includes('</feed>', lastEntryEnd)) {
      return `${trimmed.slice(0, lastEntryEnd + '</entry>'.length)}</feed>`;
    }
  }
  return trimmed;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractRegexTag(block: string, tagPattern: string): string | undefined {
  const match = block.match(new RegExp(`<${tagPattern}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagPattern}>`, 'i'));
  if (!match?.[1]) return undefined;
  const cleaned = decodeXmlEntities(match[1].trim());
  return cleaned || undefined;
}

function parseODataXmlWithRegex(xml: string): ODataPackageEntry[] {
  const out: ODataPackageEntry[] = [];
  const entryMatches = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? [];
  for (const block of entryMatches) {
    const atomId = extractRegexTag(block, 'id');
    const atomIdMatch = atomId?.match(/Id='([^']+)'/i);
    const id =
      extractRegexTag(block, 'd:Id') ||
      atomIdMatch?.[1] ||
      extractRegexTag(block, 'title');
    const version = extractRegexTag(block, 'd:Version') || extractRegexTag(block, 'Version');
    if (!id || !version) continue;

    const dlText = extractRegexTag(block, 'd:DownloadCount');
    const verDlText = extractRegexTag(block, 'd:VersionDownloadCount');
    const sizeText = extractRegexTag(block, 'd:PackageSize');
    const pubText = extractRegexTag(block, 'd:Published');
    const isLatestText = extractRegexTag(block, 'd:IsLatestVersion');
    const dlNum = dlText ? Number(dlText) : NaN;
    const verDlNum = verDlText ? Number(verDlText) : NaN;
    const sizeNum = sizeText ? Number(sizeText) : NaN;

    out.push({
      id,
      version,
      description:
        extractRegexTag(block, 'd:Summary') ||
        extractRegexTag(block, 'summary') ||
        extractRegexTag(block, 'd:Description'),
      homepage:
        extractRegexTag(block, 'd:ProjectUrl') || extractRegexTag(block, 'd:PackageProjectUrl'),
      repository: cleanRepoUrl(
        extractRegexTag(block, 'd:ProjectSourceUrl') || extractRegexTag(block, 'd:PackageSourceUrl')
      ),
      downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
      versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
      sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
      published: pubText ? pubText.slice(0, 10) : undefined,
      isLatest: isLatestText === 'true',
    });
  }
  return out;
}

function normalizeODataJsonRecord(raw: Record<string, unknown>): ODataPackageEntry | null {
  const id = String(raw.Id ?? raw.id ?? '').trim();
  const version = String(raw.Version ?? raw.version ?? '').trim();
  if (!id || !version) return null;
  const dlRaw = raw.DownloadCount ?? raw.downloadCount;
  const verDlRaw = raw.VersionDownloadCount ?? raw.versionDownloadCount;
  const sizeRaw = raw.PackageSize ?? raw.packageSize;
  const dlNum = typeof dlRaw === 'number' ? dlRaw : Number(dlRaw);
  const verDlNum = typeof verDlRaw === 'number' ? verDlRaw : Number(verDlRaw);
  const sizeNum = typeof sizeRaw === 'number' ? sizeRaw : Number(sizeRaw);
  const rawRepo =
    typeof raw.ProjectSourceUrl === 'string' && raw.ProjectSourceUrl.trim()
      ? raw.ProjectSourceUrl.trim()
      : typeof raw.PackageSourceUrl === 'string' && raw.PackageSourceUrl.trim()
        ? raw.PackageSourceUrl.trim()
        : undefined;
  return {
    id,
    version,
    description:
      typeof raw.Summary === 'string' && raw.Summary.trim()
        ? raw.Summary.trim()
        : typeof raw.Description === 'string'
          ? raw.Description.trim()
          : undefined,
    homepage:
      typeof raw.ProjectUrl === 'string' && raw.ProjectUrl.trim()
        ? raw.ProjectUrl.trim()
        : typeof raw.PackageProjectUrl === 'string' && raw.PackageProjectUrl.trim()
          ? raw.PackageProjectUrl.trim()
          : undefined,
    repository: cleanRepoUrl(rawRepo),
    downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
    versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
    sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
    published: typeof raw.Published === 'string' ? raw.Published.slice(0, 10) : undefined,
    isLatest: Boolean(raw.IsLatestVersion),
  };
}

async function fetchODataEntries(url: string, timeoutMs = 8000): Promise<ODataPackageEntry[]> {
  try {
    const res = await fetchWithFallback(
      url,
      'application/atom+xml, application/xml, text/xml, */*',
      timeoutMs
    );
    if (!res?.ok) return [];
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as {
        d?: { results?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | Record<string, unknown>;
        value?: Array<Record<string, unknown>>;
      };
      let list: Array<Record<string, unknown>> = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (Array.isArray(parsed.value)) {
        list = parsed.value;
      } else if (Array.isArray(parsed.d)) {
        list = parsed.d;
      } else if (parsed.d && typeof parsed.d === 'object' && 'results' in parsed.d && Array.isArray(parsed.d.results)) {
        list = parsed.d.results;
      } else if (parsed.d && typeof parsed.d === 'object') {
        list = [parsed.d as Record<string, unknown>];
      }
      return list
        .map(normalizeODataJsonRecord)
        .filter((item): item is ODataPackageEntry => item !== null);
    }

    if (trimmed.startsWith('<')) {
      const sanitized = sanitizeODataXmlFeed(trimmed);
      if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(sanitized, 'text/xml');
        const entries = Array.from(doc.getElementsByTagName('entry'));
        if (entries.length > 0) {
          const out: ODataPackageEntry[] = [];
          for (const entry of entries) {
            const atomId = getDirectAtomChildText(entry, 'id');
            const atomIdMatch = atomId?.match(/Id='([^']+)'/i);
            const id =
              getXmlTagText(entry, 'Id') ||
              atomIdMatch?.[1] ||
              getDirectAtomChildText(entry, 'title');
            const version = getXmlTagText(entry, 'Version');
            if (!id || !version) continue;
            const dlText = getXmlTagText(entry, 'DownloadCount');
            const verDlText = getXmlTagText(entry, 'VersionDownloadCount');
            const sizeText = getXmlTagText(entry, 'PackageSize');
            const pubText = getXmlTagText(entry, 'Published');
            const isLatestText = getXmlTagText(entry, 'IsLatestVersion');
            const dlNum = dlText ? Number(dlText) : NaN;
            const verDlNum = verDlText ? Number(verDlText) : NaN;
            const sizeNum = sizeText ? Number(sizeText) : NaN;
            out.push({
              id,
              version,
              description:
                getXmlTagText(entry, 'Summary') ||
                getDirectAtomChildText(entry, 'summary') ||
                getXmlTagText(entry, 'Description'),
              homepage: getXmlTagText(entry, 'ProjectUrl') || getXmlTagText(entry, 'PackageProjectUrl'),
              repository: cleanRepoUrl(
                getXmlTagText(entry, 'ProjectSourceUrl') || getXmlTagText(entry, 'PackageSourceUrl')
              ),
              downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
              versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
              sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
              published: pubText ? pubText.slice(0, 10) : undefined,
              isLatest: isLatestText === 'true',
            });
          }
          if (out.length > 0) return out;
        }
      }
      return parseODataXmlWithRegex(sanitized);
    }

    return [];
  } catch {
    return [];
  }
}

function pickLatestComposerVersion(
  versions?: Record<
    string,
    { version?: string; time?: string; homepage?: string; license?: string | string[]; source?: { url?: string } }
  >
): {
  version?: string;
  homepage?: string;
  repository?: string;
  license?: string;
  entries: Array<{ version: string; date: string }>;
} {
  if (!versions) return { entries: [] };
  const all = Object.values(versions)
    .filter((v) => v.version && v.time)
    .map((v) => ({
      version: v.version!.replace(/^v/, ''),
      rawVersion: v.version!,
      date: v.time!.slice(0, 10),
      time: v.time!,
      homepage: v.homepage,
      license: Array.isArray(v.license) ? v.license[0] : v.license,
      repository: cleanRepoUrl(v.source?.url),
      isDev: /dev/i.test(v.version!),
    }))
    .sort((a, b) => b.time.localeCompare(a.time));

  const stable = all.filter((v) => !v.isDev);
  const chosen = stable.length > 0 ? stable : all;
  const top = chosen[0];
  return {
    version: top?.version,
    homepage: top?.homepage,
    repository: top?.repository,
    license: top?.license,
    entries: chosen.slice(0, 8).map((v) => ({ version: v.version, date: v.date })),
  };
}

export async function lookupPackageMetadata(
  rawName: string,
  ecosystem: Ecosystem = 'javascript',
  rawJsrName?: string
): Promise<PackageLookupResult> {
  const name = rawName.trim();
  const empty: PackageLookupResult = {
    found: false,
    hasNpm: false,
    hasJsr: false,
    hasJsdelivr: false,
    hasUmd: false,
    hasRubygems: false,
    hasPypi: false,
    hasCargo: false,
    hasComposer: false,
    hasNuget: false,
    hasChoco: false,
    hasPsgallery: false,
  };

  if (!name || name.length < 2) return empty;

  if (ecosystem === 'ruby') {
    const gem = await fetchJsonWithTimeout<RubyGemResponse>(
      `https://rubygems.org/api/v1/gems/${encodeURIComponent(name)}.json`,
      5500
    );
    if (!gem?.version) return empty;
    return {
      ...empty,
      found: true,
      latestVersion: gem.version,
      description: gem.info,
      homepage: gem.homepage_uri || gem.project_uri,
      repository: cleanRepoUrl(gem.source_code_uri),
      hasRubygems: true,
    };
  }

  if (ecosystem === 'python') {
    const pypi = await fetchJsonWithTimeout<PyPiPackageResponse>(
      `https://pypi.org/pypi/${encodeURIComponent(name)}/json`,
      5500
    );
    if (!pypi?.info?.version) return empty;
    const urls = pypi.info.project_urls ?? {};
    const repo =
      urls.Source ||
      urls['Source Code'] ||
      urls.Repository ||
      urls.GitHub ||
      urls.GitLab;
    return {
      ...empty,
      found: true,
      latestVersion: pypi.info.version,
      description: pypi.info.summary,
      homepage: pypi.info.home_page || pypi.info.project_url || urls.Homepage,
      repository: cleanRepoUrl(repo),
      hasPypi: true,
    };
  }

  if (ecosystem === 'rust') {
    const crateRes = await fetchJsonWithTimeout<CratesIoCrateResponse>(
      `https://crates.io/api/v1/crates/${encodeURIComponent(name)}`,
      5500
    );
    const ver = crateRes?.crate?.max_stable_version || crateRes?.crate?.max_version;
    if (!crateRes?.crate || !ver) return empty;
    return {
      ...empty,
      found: true,
      latestVersion: ver,
      description: crateRes.crate.description,
      homepage: crateRes.crate.homepage || `https://crates.io/crates/${crateRes.crate.name}`,
      repository: cleanRepoUrl(crateRes.crate.repository),
      hasCargo: true,
    };
  }

  if (ecosystem === 'php') {
    if (!name.includes('/') || name.endsWith('/')) return empty;
    const [vendor, pkg] = name.split('/');
    if (!vendor || !pkg) return empty;
    const packagist = await fetchJsonWithTimeout<PackagistPackageResponse>(
      `https://packagist.org/packages/${encodeURIComponent(vendor)}/${encodeURIComponent(pkg)}.json`,
      5500
    );
    const p = packagist?.package;
    if (!p) return empty;
    const picked = pickLatestComposerVersion(p.versions);
    return {
      ...empty,
      found: Boolean(picked.version),
      latestVersion: picked.version,
      description: p.description,
      homepage: picked.homepage || `https://packagist.org/packages/${p.name ?? name}`,
      repository: picked.repository || cleanRepoUrl(p.repository),
      hasComposer: true,
    };
  }

  if (ecosystem === 'dotnet') {
    let search = await fetchJsonWithTimeout<NuGetSearchResponse>(
      `https://azuresearch-usnc.nuget.org/query?q=packageid:${encodeURIComponent(name)}&prerelease=false&take=5`,
      5500
    );
    if (!search?.data?.length) {
      search = await fetchJsonWithTimeout<NuGetSearchResponse>(
        `https://azuresearch-usnc.nuget.org/query?q=packageid:${encodeURIComponent(name)}&prerelease=true&take=5`,
        5500
      );
    }
    const exact =
      search?.data?.find((d) => d.id?.toLowerCase() === name.toLowerCase()) ?? search?.data?.[0];
    if (!exact?.version) return empty;
    return {
      ...empty,
      found: true,
      latestVersion: exact.version,
      description: exact.description || exact.summary,
      homepage: exact.projectUrl || `https://www.nuget.org/packages/${exact.id ?? name}`,
      hasNuget: true,
    };
  }

  if (ecosystem === 'chocolatey') {
    const escaped = name.replace(/'/g, "''");
    const entries = await fetchODataEntries(
      `https://community.chocolatey.org/api/v2/FindPackagesById()?id='${encodeURIComponent(escaped)}'&$orderby=Published%20desc&$top=5`,
      6000
    );
    const latest = entries.find((e) => e.isLatest) ?? entries[0];
    if (!latest?.version) return empty;
    return {
      ...empty,
      found: true,
      latestVersion: latest.version,
      description: latest.description,
      homepage: latest.homepage || `https://community.chocolatey.org/packages/${latest.id}`,
      repository: latest.repository,
      hasChoco: true,
    };
  }

  if (ecosystem === 'powershell') {
    const escaped = name.replace(/'/g, "''");
    const entries = await fetchODataEntries(
      `https://www.powershellgallery.com/api/v2/FindPackagesById()?id='${encodeURIComponent(escaped)}'&$orderby=Published%20desc&$top=5`,
      6000
    );
    const latest = entries.find((e) => e.isLatest) ?? entries[0];
    if (!latest?.version) return empty;
    return {
      ...empty,
      found: true,
      latestVersion: latest.version,
      description: latest.description,
      homepage: latest.homepage || `https://www.powershellgallery.com/packages/${latest.id}`,
      repository: latest.repository,
      hasPsgallery: true,
    };
  }

  // JavaScript ecosystem lookup
  const normalizedName = normalizeJsScopeInput(name);
  const jsrTarget = normalizeJsScopeInput(
    (rawJsrName ?? '').trim() || (normalizedName.startsWith('@') && normalizedName.includes('/') ? normalizedName : '')
  );
  const jsdParsed = parseJsDelivrTarget(normalizedName);
  const canQueryNpm =
    jsdParsed.type === 'npm' &&
    normalizedName.length >= 2 &&
    !normalizedName.endsWith('/') &&
    (!normalizedName.startsWith('@') || normalizedName.includes('/'));
  const canQueryGh = jsdParsed.type === 'gh' && jsdParsed.target.includes('/');
  const canQueryJsr =
    jsrTarget.startsWith('@') &&
    jsrTarget.includes('/') &&
    !jsrTarget.endsWith('/') &&
    jsrTarget.length >= 4;

  if (!canQueryNpm && !canQueryJsr && !canQueryGh) return empty;

  const encoded = encodeURIComponent(normalizedName);
  const [jsrScopeRaw, jsrPkgRaw] = canQueryJsr ? jsrTarget.slice(1).split('/') : ['', ''];

  const [npmLatest, jsrMeta, jsrApiPkg, jsdPkg, unpkgPkg] = await Promise.all([
    canQueryNpm
      ? fetchJsonWithTimeout<NpmLatestResponse>(
          `https://registry.npmjs.org/${encoded}/latest`,
          5000
        )
      : Promise.resolve(null),
    canQueryJsr
      ? fetchJsonWithTimeout<JsrMetaResponse>(`https://jsr.io/${jsrTarget}/meta.json`, 5000)
      : Promise.resolve(null),
    canQueryJsr && jsrScopeRaw && jsrPkgRaw
      ? fetchJsonWithTimeout<JsrApiPackageResponse>(
          `https://api.jsr.io/scopes/${encodeURIComponent(jsrScopeRaw)}/packages/${encodeURIComponent(jsrPkgRaw)}`,
          5000
        )
      : Promise.resolve(null),
    canQueryNpm || canQueryGh
      ? fetchJsonWithTimeout<JsDelivrPackageResponse>(
          `https://data.jsdelivr.com/v1/packages/${jsdParsed.type}/${jsdParsed.target}`,
          5000
        )
      : Promise.resolve(null),
    canQueryNpm
      ? fetchJsonWithTimeout<NpmLatestResponse>(`https://unpkg.com/${normalizedName}/package.json`, 4500)
      : Promise.resolve(null),
  ]);

  const effectiveNpm = npmLatest?.version ? npmLatest : unpkgPkg;
  const hasNpm = Boolean(npmLatest?.version);
  const hasJsr = Boolean(jsrMeta?.latest || jsrApiPkg?.latestVersion);
  const hasJsdelivr = Boolean(jsdPkg?.tags?.latest || jsdPkg?.versions?.length || hasNpm);
  const hasUmd = Boolean(
    unpkgPkg?.version ||
      effectiveNpm?.unpkg ||
      effectiveNpm?.jsdelivr ||
      effectiveNpm?.browser
  );

  const latestVersion =
    effectiveNpm?.version ||
    jsrMeta?.latest ||
    jsrApiPkg?.latestVersion ||
    extractJsDelivrLatestVersion(jsdPkg);

  const jsrRepo = jsrApiPkg?.githubRepository
    ? `https://github.com/${jsrApiPkg.githubRepository.owner}/${jsrApiPkg.githubRepository.name}`
    : undefined;

  return {
    ...empty,
    found: Boolean(latestVersion),
    latestVersion,
    description: effectiveNpm?.description || jsrApiPkg?.description,
    homepage: effectiveNpm?.homepage,
    repository: cleanRepoUrl(effectiveNpm?.repository) || jsrRepo,
    hasNpm,
    hasJsr,
    hasJsdelivr,
    hasUmd,
  };
}

export async function discoverPackages(
  query: string,
  source: 'npm' | 'jsr' | 'rubygems' | 'pypi' | 'cargo' | 'composer' | 'nuget' | 'choco' | 'psgallery'
): Promise<DiscoveredPackage[]> {
  const clean = query.trim();
  if (!clean) return [];

  if (source === 'jsr') {
    const scope = clean.replace(/^@/, '').split('/')[0];
    if (!scope) return [];
    const res = await fetchJsonWithTimeout<JsrScopeListResponse>(
      `https://api.jsr.io/scopes/${encodeURIComponent(scope)}/packages?limit=30`,
      8000
    );
    const items = res?.items ?? (Array.isArray(res) ? (res as JsrApiPackageResponse[]) : []);
    return items
      .filter((item) => item.scope && item.name)
      .map((item) => {
        const fullName = `@${item.scope}/${item.name}`;
        return {
          name: fullName,
          ecosystem: 'javascript' as const,
          scope: `@${item.scope}`,
          version: item.latestVersion || '0.1.0',
          description: item.description || '',
          source: 'jsr' as const,
          homepage: `https://jsr.io/${fullName}`,
          repository: item.githubRepository
            ? `https://github.com/${item.githubRepository.owner}/${item.githubRepository.name}`
            : undefined,
        };
      });
  }

  if (source === 'rubygems') {
    const isOwner = clean.startsWith('owner:') || clean.startsWith('author:');
    const url = isOwner
      ? `https://rubygems.org/api/v1/owners/${encodeURIComponent(clean.replace(/^(owner|author):/, '').trim())}/gems.json`
      : `https://rubygems.org/api/v1/search.json?query=${encodeURIComponent(clean)}`;

    const list = await fetchJsonWithTimeout<RubyGemResponse[]>(url, 8000);
    if (!Array.isArray(list)) return [];
    return list
      .filter((g) => g.name)
      .slice(0, 25)
      .map((g) => ({
        name: g.name!,
        ecosystem: 'ruby' as const,
        scope: 'ruby',
        version: g.version || '0.1.0',
        description: g.info || '',
        source: 'rubygems' as const,
        homepage: g.homepage_uri || g.project_uri,
        repository: cleanRepoUrl(g.source_code_uri),
      }));
  }

  if (source === 'pypi') {
    const candidates = clean
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);
    const results = await Promise.all(
      candidates.map((pkg) =>
        fetchJsonWithTimeout<PyPiPackageResponse>(
          `https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`,
          6000
        )
      )
    );
    const out: DiscoveredPackage[] = [];
    for (const r of results) {
      if (!r?.info?.name) continue;
      const urls = r.info.project_urls ?? {};
      out.push({
        name: r.info.name,
        ecosystem: 'python',
        scope: 'python',
        version: r.info.version || '0.1.0',
        description: r.info.summary || '',
        source: 'pypi',
        homepage: r.info.home_page || r.info.project_url || urls.Homepage,
        repository: cleanRepoUrl(
          urls.Source || urls['Source Code'] || urls.Repository || urls.GitHub || urls.GitLab
        ),
      });
    }
    return out;
  }

  if (source === 'cargo') {
    const res = await fetchJsonWithTimeout<CratesIoSearchResponse>(
      `https://crates.io/api/v1/crates?q=${encodeURIComponent(clean)}&per_page=25`,
      8000
    );
    if (!res?.crates?.length) return [];
    return res.crates
      .filter((c) => c.name)
      .map((c) => ({
        name: c.name!,
        ecosystem: 'rust' as const,
        scope: 'cargo',
        version: c.max_stable_version || c.max_version || '0.1.0',
        description: c.description || '',
        source: 'cargo' as const,
        homepage: c.homepage || `https://crates.io/crates/${c.name}`,
        repository: cleanRepoUrl(c.repository),
      }));
  }

  if (source === 'composer') {
    const res = await fetchJsonWithTimeout<PackagistSearchResponse>(
      `https://packagist.org/search.json?q=${encodeURIComponent(clean)}&per_page=25`,
      8000
    );
    if (!res?.results?.length) return [];
    return res.results
      .filter((r) => r.name)
      .map((r) => ({
        name: r.name!,
        ecosystem: 'php' as const,
        scope: parseScope(r.name!, 'php'),
        version: '1.0.0',
        description: r.description || '',
        source: 'composer' as const,
        homepage: r.url || `https://packagist.org/packages/${r.name}`,
        repository: cleanRepoUrl(r.repository),
      }));
  }

  if (source === 'nuget') {
    let res = await fetchJsonWithTimeout<NuGetSearchResponse>(
      `https://azuresearch-usnc.nuget.org/query?q=${encodeURIComponent(clean)}&prerelease=false&take=25`,
      8000
    );
    if (!res?.data?.length) {
      res = await fetchJsonWithTimeout<NuGetSearchResponse>(
        `https://azuresearch-usnc.nuget.org/query?q=${encodeURIComponent(clean)}&prerelease=true&take=25`,
        8000
      );
    }
    if (!res?.data?.length) return [];
    return res.data
      .filter((d) => d.id)
      .map((d) => ({
        name: d.id!,
        ecosystem: 'dotnet' as const,
        scope: 'nuget',
        version: d.version || '1.0.0',
        description: d.description || d.summary || '',
        source: 'nuget' as const,
        homepage: d.projectUrl || `https://www.nuget.org/packages/${d.id}`,
      }));
  }

  if (source === 'choco' || source === 'psgallery') {
    const isChoco = source === 'choco';
    const base = isChoco
      ? 'https://community.chocolatey.org/api/v2'
      : 'https://www.powershellgallery.com/api/v2';
    const escapedExact = clean.replace(/'/g, "''");
    const escapedLower = clean.toLowerCase().replace(/'/g, "''");

    const [primaryEntries, exactEntries] = await Promise.all([
      isChoco
        ? fetchODataEntries(
            `${base}/Search()?searchTerm='${encodeURIComponent(escapedExact)}'&$filter=IsLatestVersion&includePrerelease=false&$top=20`,
            8000
          )
        : fetchODataEntries(
            `${base}/Packages()?$filter=IsLatestVersion%20eq%20true%20and%20substringof('${encodeURIComponent(escapedLower)}',tolower(Id))&$orderby=DownloadCount%20desc&$top=20`,
            8000
          ),
      fetchODataEntries(
        `${base}/FindPackagesById()?id='${encodeURIComponent(escapedExact)}'&$orderby=Published%20desc&$top=4`,
        7000
      ),
    ]);

    let combined = [...primaryEntries];
    if (combined.length === 0 && !isChoco) {
      combined = await fetchODataEntries(
        `${base}/Packages()?$filter=IsLatestVersion%20eq%20true%20and%20substringof('${encodeURIComponent(escapedLower)}',tolower(Id))&$top=20`,
        7500
      );
    }

    const bestExact = exactEntries.find((e) => e.isLatest) ?? exactEntries[0];
    if (bestExact) {
      combined = [bestExact, ...combined];
    }

    const byId = new Map<string, ODataPackageEntry>();
    for (const entry of combined) {
      const key = entry.id.toLowerCase();
      const prev = byId.get(key);
      if (!prev || (!prev.isLatest && entry.isLatest)) {
        byId.set(key, entry);
      }
    }

    const deduped = Array.from(byId.values()).sort((a, b) => {
      const aExact = a.id.toLowerCase() === clean.toLowerCase() ? 1 : 0;
      const bExact = b.id.toLowerCase() === clean.toLowerCase() ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return 0;
    });

    const eco: Ecosystem = isChoco ? 'chocolatey' : 'powershell';
    const scopeName = isChoco ? 'choco' : 'psgallery';
    return deduped.slice(0, 25).map((e) => ({
      name: e.id,
      ecosystem: eco,
      scope: scopeName,
      version: e.version,
      description: e.description || '',
      source,
      homepage:
        e.homepage ||
        (isChoco
          ? `https://community.chocolatey.org/packages/${e.id}`
          : `https://www.powershellgallery.com/packages/${e.id}`),
      repository: e.repository,
    }));
  }

  // npm search supports '@scope', 'maintainer:username', or package keywords
  const searchQuery =
    clean.startsWith('@') && !clean.includes('/')
      ? `scope:${clean.slice(1)}`
      : clean;

  const res = await fetchJsonWithTimeout<NpmSearchResponse>(
    `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(searchQuery)}&size=25`,
    8000
  );

  if (!res?.objects?.length) return [];

  return res.objects
    .map((o) => o.package)
    .filter((p): p is NonNullable<typeof p> & { name: string } => Boolean(p?.name))
    .map((p) => ({
      name: p.name,
      ecosystem: 'javascript' as const,
      scope: parseScope(p.name, 'javascript'),
      version: p.version || '0.1.0',
      description: p.description || '',
      source: 'npm' as const,
      homepage: p.links?.homepage,
      repository: p.links?.repository,
    }));
}

export function buildPackageRecordFromDiscovery(item: DiscoveredPackage): PackageRecord {
  const today = new Date().toISOString().slice(0, 10);
  const isJsSource = item.source === 'npm' || item.source === 'jsr';
  return {
    id: `${slugId(item.name)}-${Date.now().toString(36)}`,
    name: item.name,
    ecosystem: item.ecosystem,
    scope: item.scope,
    description: item.description,
    homepage: item.homepage,
    repository: item.repository,
    channels: {
      npm: isJsSource ? item.name : undefined,
      jsr: item.source === 'jsr' ? item.name : undefined,
      jsdelivr: isJsSource ? item.name : undefined,
      umd: isJsSource ? item.name : undefined,
      rubygems: item.source === 'rubygems' ? item.name : undefined,
      pypi: item.source === 'pypi' ? item.name : undefined,
      cargo: item.source === 'cargo' ? item.name : undefined,
      composer: item.source === 'composer' ? item.name : undefined,
      nuget: item.source === 'nuget' ? item.name : undefined,
      choco: item.source === 'choco' ? item.name : undefined,
      psgallery: item.source === 'psgallery' ? item.name : undefined,
    },
    latestVersion: item.version,
    dailySeries: [
      {
        date: today,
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
      },
    ],
    releases: [
      {
        id: `rel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        version: item.version,
        date: today,
        channel: item.source,
        tag: 'latest',
        notes: 'Added to PkgPulse tracker',
      },
    ],
    lastSyncedAt: null,
    syncSource: 'manual',
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(workers);
  return results;
}

export async function syncPackagesWithPool(
  targets: PackageRecord[],
  concurrency = 4,
  onProgress?: (completed: number, total: number, current: PackageRecord) => void
): Promise<PackageRecord[]> {
  let completed = 0;
  return runWithConcurrency(targets, concurrency, async (pkg) => {
    const updated = await syncPackageLive(pkg);
    completed += 1;
    onProgress?.(completed, targets.length, updated);
    return updated;
  });
}

export async function syncPackageLive(pkg: PackageRecord): Promise<PackageRecord> {
  const incomingDays = new Map<string, Partial<DailyMetricPoint>>();
  const newReleases: ReleaseEntry[] = [...pkg.releases];
  const syncStatus: Partial<Record<RegistryChannel, string>> = {};
  const syncErrors: Partial<Record<RegistryChannel, string>> = {};
  const ecosystem = inferEcosystem(pkg);

  let description = pkg.description;
  let homepage = pkg.homepage;
  let repository = pkg.repository;
  let latestVersion = pkg.latestVersion;
  let unpackedSizeKb = pkg.unpackedSizeKb;
  let lifetimeDownloads = pkg.lifetimeDownloads;
  let deprecated = pkg.deprecated;
  let license = pkg.license;
  let repoHealth: RepoHealth | undefined = pkg.repoHealth;
  let bundleMetrics: BundleMetrics | undefined = pkg.bundleMetrics;
  let advisories: SecurityAdvisory[] | undefined = pkg.advisories;
  let versionBreakdown: VersionBreakdownItem[] | undefined = pkg.versionBreakdown;

  const existingReleaseKeys = new Set(
    pkg.releases.map((r) => `${r.channel}:${r.version}`)
  );

  // 1. npm Downloads & Registry Metadata (JavaScript only)
  const rawNpmName = ecosystem === 'javascript' ? pkg.channels.npm?.trim() : undefined;
  const npmCandidates: string[] = [];
  if (rawNpmName) {
    const decompat = fromJsrNpmCompat(rawNpmName);
    if (decompat) npmCandidates.push(decompat);
    const normalized = normalizeJsScopeInput(rawNpmName);
    if (normalized && !npmCandidates.includes(normalized)) npmCandidates.push(normalized);
    if (!npmCandidates.includes(rawNpmName)) npmCandidates.push(rawNpmName);
  }
  const normalizedPkgName = ecosystem === 'javascript' ? normalizeJsScopeInput(pkg.name) : '';
  if (normalizedPkgName && !normalizedPkgName.startsWith('gh/') && pkg.channels.npm && !npmCandidates.includes(normalizedPkgName)) {
    npmCandidates.push(normalizedPkgName);
  }

  let npmName = npmCandidates[0];
  let npmCreatedAt: string | undefined;
  let npmFetchedStart: string | undefined;
  if (ecosystem === 'javascript' && npmName) {
    let dlData: NpmDownloadRangeResponse | null = null;
    let metaData: NpmRegistryResponse | null = null;

    // npm downloads range API supports up to ~18 months (~540 days) per single request
    const npmEndStr = new Date().toISOString().slice(0, 10);
    const npmStartStr = new Date(Date.now() - 540 * 86400000).toISOString().slice(0, 10);

    for (const candidate of npmCandidates) {
      const encoded = encodeURIComponent(candidate);
      const [dlRes, metaRes] = await Promise.all([
        fetchJsonDiagnostic<NpmDownloadRangeResponse>(
          `https://api.npmjs.org/downloads/range/${npmStartStr}:${npmEndStr}/${encoded}`,
          9500
        ),
        fetchJsonDiagnostic<NpmRegistryResponse>(
          `https://registry.npmjs.org/${encoded}`
        ),
      ]);
      if (dlRes.data?.downloads?.length || metaRes.data) {
        npmName = candidate;
        dlData = dlRes.data;
        metaData = metaRes.data;
        delete syncErrors.npm;
        break;
      }
      if (dlRes.error || metaRes.error) {
        syncErrors.npm = dlRes.error || metaRes.error;
      }
    }

    if (dlData?.downloads?.length) {
      for (const row of dlData.downloads) {
        const prev = incomingDays.get(row.day) ?? {};
        incomingDays.set(row.day, { ...prev, npm: row.downloads });
      }
      npmFetchedStart = dlData.downloads[0]?.day ?? npmStartStr;
      syncStatus.npm = `Synced (${dlData.downloads.length}d)`;
    } else {
      syncStatus.npm = 'No download data';
    }

    if (metaData?.time?.created) {
      npmCreatedAt = metaData.time.created.slice(0, 10);
    }

    if (metaData) {
      if (metaData.description) description = metaData.description;
      if (metaData.homepage) homepage = metaData.homepage;
      if (metaData.license) {
        license = typeof metaData.license === 'string' ? metaData.license : metaData.license.type;
      }
      const cleanedRepo = cleanRepoUrl(metaData.repository);
      if (cleanedRepo) repository = cleanedRepo;

      const latest = metaData['dist-tags']?.latest;
      if (latest) {
        latestVersion = latest;
        const verMeta = metaData.versions?.[latest];
        const sizeBytes = verMeta?.dist?.unpackedSize;
        if (sizeBytes) {
          unpackedSizeKb = Math.round(sizeBytes / 1024);
        }
        deprecated = verMeta?.deprecated || undefined;
        if (!license && verMeta?.license) {
          license = typeof verMeta.license === 'string' ? verMeta.license : verMeta.license.type;
        }
      }

      if (metaData.time) {
        const recentVersions = Object.entries(metaData.time)
          .filter(([k]) => k !== 'created' && k !== 'modified')
          .sort((a, b) => b[1].localeCompare(a[1]))
          .slice(0, 8);

        for (const [ver, iso] of recentVersions) {
          const key = `npm:${ver}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-npm-${ver}`,
              version: ver,
              date: iso.slice(0, 10),
              channel: 'npm',
              tag: ver === latest ? 'latest' : undefined,
              sizeKb: ver === latest ? unpackedSizeKb : undefined,
            });
          }
        }
      }
    }
  }

  // 2. jsDelivr CDN Hits (npm and gh/owner/repo) + UMD file hits (JavaScript ecosystem ONLY)
  const jsdCandidates: Array<{ type: 'npm' | 'gh'; target: string }> = [];
  const pushJsdCandidate = (raw?: string | null) => {
    if (!raw?.trim()) return;
    const trimmed = raw.trim();
    const decompat = fromJsrNpmCompat(trimmed);
    if (decompat) {
      const p = parseJsDelivrTarget(decompat);
      if (!jsdCandidates.some((c) => c.type === p.type && c.target === p.target)) {
        jsdCandidates.push(p);
      }
    }
    const normalized = normalizeJsScopeInput(trimmed);
    const parsedNorm = parseJsDelivrTarget(normalized);
    if (parsedNorm.target && !jsdCandidates.some((c) => c.type === parsedNorm.type && c.target === parsedNorm.target)) {
      jsdCandidates.push(parsedNorm);
    }
    const parsedRaw = parseJsDelivrTarget(trimmed);
    if (
      parsedRaw.target &&
      !trimmed.startsWith('@') &&
      !trimmed.startsWith('gh/') &&
      !trimmed.startsWith('npm/') &&
      trimmed.includes('/')
    ) {
      if (!jsdCandidates.some((c) => c.type === 'gh' && c.target === trimmed)) {
        jsdCandidates.push({ type: 'gh', target: trimmed });
      }
    }
  };

  if (ecosystem === 'javascript') {
    pushJsdCandidate(pkg.channels.jsdelivr);
    pushJsdCandidate(npmName);
    pushJsdCandidate(pkg.name);
    if (pkg.channels.jsr) {
      pushJsdCandidate(pkg.channels.jsr);
      const jsrCompat = toJsrNpmCompat(pkg.channels.jsr);
      if (jsrCompat) pushJsdCandidate(jsrCompat);
    }
    pushJsdCandidate(pkg.channels.umd);
    if (repository) {
      const ghRepoMatch = repository.match(/github\.com\/([^/]+\/[^/#?]+)/i);
      if (ghRepoMatch?.[1]) {
        pushJsdCandidate(`gh/${ghRepoMatch[1].replace(/\.git$/, '')}`);
      }
    }
  }

  if (ecosystem === 'javascript' && jsdCandidates.length > 0) {
    let chosenCandidate = jsdCandidates[0];
    let jsdStats: JsDelivrStatsResponse | null = null;

    // Fetch primary candidate first with period=all (full multi-year jsDelivr history since 2017)
    const primary = jsdCandidates[0];
    const primaryStats = await fetchJsonWithTimeout<JsDelivrStatsResponse>(
      `https://data.jsdelivr.com/v1/stats/packages/${primary.type}/${primary.target}?period=all`,
      9500
    );
    if (primaryStats?.hits?.dates && (primaryStats.hits.total ?? 0) > 0) {
      jsdStats = primaryStats;
    } else {
      jsdStats = primaryStats;
      if (jsdCandidates.length > 1) {
        const rest = jsdCandidates.slice(1, 5);
        const restResults = await Promise.all(
          rest.map((cand) =>
            fetchJsonWithTimeout<JsDelivrStatsResponse>(
              `https://data.jsdelivr.com/v1/stats/packages/${cand.type}/${cand.target}?period=all`,
              9500
            )
          )
        );
        const winnerIdx = restResults.findIndex((r) => r?.hits?.dates && (r.hits.total ?? 0) > 0);
        if (winnerIdx >= 0) {
          chosenCandidate = rest[winnerIdx];
          jsdStats = restResults[winnerIdx];
        } else if (!jsdStats?.hits?.dates) {
          const validIdx = restResults.findIndex((r) => Boolean(r?.hits?.dates));
          if (validIdx >= 0) {
            chosenCandidate = rest[validIdx];
            jsdStats = restResults[validIdx];
          }
        }
      }
    }

    const { type: jsdType, target: jsdTarget } = chosenCandidate;
    const [jsdVersions, jsdMeta] = await Promise.all([
      fetchJsonWithTimeout<JsDelivrVersionStatsEntry[]>(
        `https://data.jsdelivr.com/v1/stats/packages/${jsdType}/${jsdTarget}/versions?period=month`
      ),
      fetchJsonWithTimeout<JsDelivrPackageResponse>(
        `https://data.jsdelivr.com/v1/packages/${jsdType}/${jsdTarget}`
      ),
    ]);

    const jsdDatesMap = jsdStats?.hits?.dates;
    const jsdTotalHits = jsdStats?.hits?.total ?? 0;
    if (jsdDatesMap && (pkg.channels.jsdelivr || npmName || pkg.channels.jsr || ecosystem === 'javascript')) {
      for (const [day, hits] of Object.entries(jsdDatesMap)) {
        const prev = incomingDays.get(day) ?? {};
        incomingDays.set(day, { ...prev, jsdelivr: typeof hits === 'number' ? hits : 0 });
      }
      if (jsdType === 'gh') {
        syncStatus.jsdelivr = jsdTotalHits > 0 ? 'Synced (GitHub)' : 'Synced (GitHub, 0 hits)';
      } else {
        syncStatus.jsdelivr = jsdTotalHits > 0 ? 'Synced' : 'Synced (0 hits)';
      }
    } else if (pkg.channels.jsdelivr) {
      syncStatus.jsdelivr = 'Unavailable';
    }

    const resolvedJsdVer = extractJsDelivrLatestVersion(jsdMeta);
    if (!latestVersion && resolvedJsdVer) {
      latestVersion = resolvedJsdVer;
    }

    if (Array.isArray(jsdVersions) && jsdVersions.length > 0) {
      const topVers = jsdVersions
        .filter((v): v is JsDelivrVersionStatsEntry & { version: string } =>
          Boolean(v.version) && (v.hits?.total ?? 0) > 0
        )
        .sort((a, b) => (b.hits?.total ?? 0) - (a.hits?.total ?? 0))
        .slice(0, 8)
        .map((v) => ({ version: v.version, hits: v.hits?.total ?? 0 }));
      if (topVers.length > 0) {
        versionBreakdown = topVers;
      }
    }

    if (pkg.channels.umd) {
      const umdTargetRaw = pkg.channels.umd.trim();
      const umdParsed = parseJsDelivrTarget(normalizeJsScopeInput(umdTargetRaw));
      const sameAsJsd =
        umdParsed.type === jsdType && umdParsed.target.toLowerCase() === jsdTarget.toLowerCase();

      let umdType = jsdType;
      let umdTarget = jsdTarget;
      let versionsForUmd = Array.isArray(jsdVersions) ? jsdVersions : [];
      let fallbackUmdVer = resolvedJsdVer || latestVersion;

      if (!sameAsJsd && umdTargetRaw && (jsdStats?.hits?.total ?? 0) === 0) {
        umdType = umdParsed.type;
        umdTarget = umdParsed.target;
        const [altVersions, altMeta] = await Promise.all([
          fetchJsonWithTimeout<JsDelivrVersionStatsEntry[]>(
            `https://data.jsdelivr.com/v1/stats/packages/${umdType}/${umdTarget}/versions?period=month`
          ),
          fetchJsonWithTimeout<JsDelivrPackageResponse>(
            `https://data.jsdelivr.com/v1/packages/${umdType}/${umdTarget}`
          ),
        ]);
        versionsForUmd = Array.isArray(altVersions) ? altVersions : [];
        fallbackUmdVer = extractJsDelivrLatestVersion(altMeta) || latestVersion;
      }

      const topVersions = versionsForUmd
        .filter((v): v is JsDelivrVersionStatsEntry & { version: string } =>
          Boolean(v.version) && (v.hits?.total ?? 0) > 0
        )
        .slice(0, 2)
        .map((v) => v.version);

      if (topVersions.length === 0 && fallbackUmdVer) {
        topVersions.push(fallbackUmdVer);
      }

      if (topVersions.length > 0) {
        const fileLists = await Promise.all(
          topVersions.map((ver) =>
            fetchJsonWithTimeout<JsDelivrFileEntry[]>(
              `https://data.jsdelivr.com/v1/stats/packages/${umdType}/${umdTarget}@${ver}/files?period=all`,
              9500
            )
          )
        );

        const umdByDay = new Map<string, number>();
        let umdFileCount = 0;
        for (const files of fileLists) {
          if (!Array.isArray(files)) continue;
          const umdFiles = files.filter((f) =>
            /umd|\.umd\.|browser|\.min\.m?js|global|iife/i.test(f.name)
          );
          umdFileCount += umdFiles.length;
          for (const file of umdFiles) {
            if (file.hits?.dates) {
              for (const [day, hits] of Object.entries(file.hits.dates)) {
                umdByDay.set(day, (umdByDay.get(day) ?? 0) + (typeof hits === 'number' ? hits : 0));
              }
            }
          }
        }

        if (umdFileCount > 0) {
          for (const [day, hits] of umdByDay.entries()) {
            const prev = incomingDays.get(day) ?? {};
            incomingDays.set(day, { ...prev, umd: hits });
          }
          syncStatus.umd = `Synced (${umdFileCount} UMD files)`;
        }
      }
    }
  }

  // 3. UMD / unpkg & Bundlephobia footprint verification (JavaScript ecosystem ONLY)
  const bundleTarget =
    ecosystem === 'javascript'
      ? normalizeJsScopeInput(pkg.channels.npm?.trim() || pkg.channels.umd?.trim() || '')
      : '';
  const umdName = ecosystem === 'javascript' ? pkg.channels.umd?.trim() : undefined;

  if (ecosystem === 'javascript' && bundleTarget && !bundleTarget.startsWith('gh/') && !bundleTarget.startsWith('@jsr/')) {
    const bundleRes = await fetchJsonWithTimeout<{
      size?: number;
      gzip?: number;
      dependencyCount?: number;
      hasJSModule?: unknown;
      hasSideEffects?: boolean;
    }>(
      `https://bundlephobia.com/api/size?package=${encodeURIComponent(bundleTarget)}`,
      5500
    );
    if (bundleRes && typeof bundleRes.size === 'number' && typeof bundleRes.gzip === 'number') {
      bundleMetrics = {
        minKb: Math.max(1, Math.round(bundleRes.size / 1024)),
        gzipKb: Math.max(1, Math.round(bundleRes.gzip / 1024)),
        dependencyCount: typeof bundleRes.dependencyCount === 'number' ? bundleRes.dependencyCount : 0,
        hasModule: Boolean(bundleRes.hasJSModule),
        hasSideEffects: bundleRes.hasSideEffects,
      };
      if (!unpackedSizeKb) {
        unpackedSizeKb = bundleMetrics.minKb;
      }
    }
  }

  if (ecosystem === 'javascript' && umdName && !syncStatus.umd) {
    const normalizedUmd = normalizeJsScopeInput(umdName);
    const unpkgPkg = await fetchJsonWithTimeout<NpmLatestResponse>(
      `https://unpkg.com/${normalizedUmd}/package.json`,
      5000
    );
    if (unpkgPkg?.version) {
      syncStatus.umd = `Verified (${unpkgPkg.version})`;
      if (!latestVersion) latestVersion = unpkgPkg.version;
    } else {
      syncStatus.umd = 'Manual / Cached';
    }
  }

  // 4. JSR Registry Releases, API Metadata & Daily Downloads (JavaScript ecosystem ONLY)
  const jsrNameRaw =
    ecosystem === 'javascript'
      ? pkg.channels.jsr?.trim() || (pkg.name.includes('/') && !pkg.name.startsWith('gh/') ? pkg.name : '')
      : '';
  const jsrName = normalizeJsScopeInput(jsrNameRaw);
  if (ecosystem === 'javascript' && pkg.channels.jsr && jsrName && jsrName.startsWith('@') && jsrName.includes('/')) {
    const [jsrScopeRaw, jsrPkgRaw] = jsrName.slice(1).split('/');
    const [jsrMeta, jsrApiPkg, jsrDl] = await Promise.all([
      fetchJsonWithTimeout<JsrMetaResponse>(`https://jsr.io/${jsrName}/meta.json`),
      jsrScopeRaw && jsrPkgRaw
        ? fetchJsonWithTimeout<JsrApiPackageResponse>(
            `https://api.jsr.io/scopes/${encodeURIComponent(jsrScopeRaw)}/packages/${encodeURIComponent(jsrPkgRaw)}`
          )
        : Promise.resolve(null),
      jsrScopeRaw && jsrPkgRaw
        ? fetchJsonWithTimeout<JsrDownloadsResponse>(
            `https://api.jsr.io/scopes/${encodeURIComponent(jsrScopeRaw)}/packages/${encodeURIComponent(jsrPkgRaw)}/downloads`
          )
        : Promise.resolve(null),
    ]);

    if (jsrApiPkg) {
      if (!description && jsrApiPkg.description) description = jsrApiPkg.description;
      if (!repository && jsrApiPkg.githubRepository?.owner && jsrApiPkg.githubRepository?.name) {
        repository = `https://github.com/${jsrApiPkg.githubRepository.owner}/${jsrApiPkg.githubRepository.name}`;
      }
    }

    if (jsrDl?.total?.length) {
      const jsrByDay = new Map<string, number>();
      for (const row of jsrDl.total) {
        if (!row.timeBucket || typeof row.count !== 'number') continue;
        const day = row.timeBucket.slice(0, 10);
        jsrByDay.set(day, (jsrByDay.get(day) ?? 0) + row.count);
      }
      for (const [day, count] of jsrByDay.entries()) {
        const prev = incomingDays.get(day) ?? {};
        incomingDays.set(day, { ...prev, jsr: count });
      }
    }

    if (jsrMeta?.versions) {
      const recentJsr = Object.entries(jsrMeta.versions)
        .filter(([, v]) => !v.yanked && v.createdAt)
        .sort((a, b) => (b[1].createdAt ?? '').localeCompare(a[1].createdAt ?? ''))
        .slice(0, 6);

      for (const [ver, info] of recentJsr) {
        const key = `jsr:${ver}`;
        if (!existingReleaseKeys.has(key) && info.createdAt) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-jsr-${ver}`,
            version: ver,
            date: info.createdAt.slice(0, 10),
            channel: 'jsr',
            tag: ver === jsrMeta.latest ? 'latest' : undefined,
          });
        }
      }
      if (!latestVersion && jsrMeta.latest) {
        latestVersion = jsrMeta.latest;
      }
      syncStatus.jsr = jsrDl?.total?.length ? 'Synced (JSR + releases)' : 'Releases synced';
    } else {
      syncStatus.jsr = jsrDl?.total?.length ? 'Downloads synced' : 'Cached';
    }
  }

  // 5. RubyGems Metadata, Releases & Daily Download Stats
  const gemName = pkg.channels.rubygems?.trim();
  if (gemName) {
    const encodedGem = encodeURIComponent(gemName);
    const [gemInfo, gemVersions, bestGemsDaily] = await Promise.all([
      fetchJsonWithTimeout<RubyGemResponse>(`https://rubygems.org/api/v1/gems/${encodedGem}.json`),
      fetchJsonWithTimeout<RubyGemVersionEntry[]>(
        `https://rubygems.org/api/v1/versions/${encodedGem}.json`
      ),
      fetchJsonWithTimeout<BestGemsDailyPoint[]>(
        `https://bestgems.org/api/v1/gems/${encodedGem}/daily_downloads.json`,
        6500
      ),
    ]);

    if (gemInfo) {
      if (gemInfo.info) description = gemInfo.info;
      if (gemInfo.licenses?.length) license = gemInfo.licenses.join(', ');
      if (gemInfo.homepage_uri || gemInfo.project_uri) {
        homepage = gemInfo.homepage_uri || gemInfo.project_uri;
      }
      const cleanedGemRepo = cleanRepoUrl(gemInfo.source_code_uri);
      if (cleanedGemRepo) repository = cleanedGemRepo;
      if (gemInfo.version) latestVersion = gemInfo.version;
      if (typeof gemInfo.downloads === 'number') lifetimeDownloads = gemInfo.downloads;
    }

    if (Array.isArray(gemVersions)) {
      const gemBreakdown = [...gemVersions]
        .filter((v): v is RubyGemVersionEntry & { number: string } =>
          Boolean(v.number) && typeof v.downloads_count === 'number' && v.downloads_count > 0
        )
        .sort((a, b) => (b.downloads_count ?? 0) - (a.downloads_count ?? 0))
        .slice(0, 8)
        .map((v) => ({ version: v.number, hits: v.downloads_count ?? 0 }));
      if (gemBreakdown.length > 0 && !versionBreakdown) {
        versionBreakdown = gemBreakdown;
      }
      for (const v of gemVersions.slice(0, 8)) {
        if (!v.number || !v.created_at) continue;
        const key = `rubygems:${v.number}`;
        if (!existingReleaseKeys.has(key)) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-gem-${v.number}`,
            version: v.number,
            date: v.created_at.slice(0, 10),
            channel: 'rubygems',
            tag: v.number === gemInfo?.version ? 'latest' : undefined,
          });
        }
      }
    }

    if (Array.isArray(bestGemsDaily) && bestGemsDaily.length > 0) {
      for (const pt of bestGemsDaily) {
        if (!pt.date || typeof pt.daily_downloads !== 'number') continue;
        const prev = incomingDays.get(pt.date) ?? {};
        incomingDays.set(pt.date, { ...prev, rubygems: pt.daily_downloads });
      }
      syncStatus.rubygems = `Synced (${bestGemsDaily.length}d history)`;
    } else if (gemInfo?.version) {
      syncStatus.rubygems = `Metadata synced (${gemInfo.version})`;
    } else {
      syncStatus.rubygems = 'Cached / Manual';
    }
  }

  // 6. Python (PyPI + pypistats.org) Metadata, Releases & Daily Download Stats
  const pypiName = pkg.channels.pypi?.trim();
  if (pypiName) {
    const encodedPy = encodeURIComponent(pypiName);
    const [pypiMeta, pypiOverall] = await Promise.all([
      fetchJsonWithTimeout<PyPiPackageResponse>(`https://pypi.org/pypi/${encodedPy}/json`),
      fetchJsonWithTimeout<PyPiStatsOverallResponse>(
        `https://pypistats.org/api/packages/${encodedPy}/overall?mirrors=false`,
        7000
      ),
    ]);

    if (pypiMeta?.info) {
      if (pypiMeta.info.summary) description = pypiMeta.info.summary;
      if (pypiMeta.info.license && pypiMeta.info.license.length < 48) {
        license = pypiMeta.info.license;
      }
      const urls = pypiMeta.info.project_urls ?? {};
      if (pypiMeta.info.home_page || pypiMeta.info.project_url || urls.Homepage) {
        homepage = pypiMeta.info.home_page || pypiMeta.info.project_url || urls.Homepage;
      }
      const pyRepo = cleanRepoUrl(
        urls.Source || urls['Source Code'] || urls.Repository || urls.GitHub || urls.GitLab
      );
      if (pyRepo) repository = pyRepo;
      if (pypiMeta.info.version) latestVersion = pypiMeta.info.version;

      if (pypiMeta.releases) {
        const versionEntries: Array<{ ver: string; date: string; sizeKb?: number }> = [];
        for (const [ver, files] of Object.entries(pypiMeta.releases)) {
          const first = files?.[0];
          if (!first?.upload_time_iso_8601) continue;
          versionEntries.push({
            ver,
            date: first.upload_time_iso_8601.slice(0, 10),
            sizeKb: first.size ? Math.max(1, Math.round(first.size / 1024)) : undefined,
          });
        }
        versionEntries.sort((a, b) => b.date.localeCompare(a.date));
        for (const item of versionEntries.slice(0, 8)) {
          if (item.ver === pypiMeta.info.version && item.sizeKb && !unpackedSizeKb) {
            unpackedSizeKb = item.sizeKb;
          }
          const key = `pypi:${item.ver}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-pypi-${item.ver}`,
              version: item.ver,
              date: item.date,
              channel: 'pypi',
              tag: item.ver === pypiMeta.info.version ? 'latest' : undefined,
              sizeKb: item.sizeKb,
            });
          }
        }
      }
    }

    if (pypiOverall?.data?.length) {
      for (const row of pypiOverall.data) {
        if (!row.date || typeof row.downloads !== 'number') continue;
        if (row.category && row.category !== 'without_mirrors') continue;
        const prev = incomingDays.get(row.date) ?? {};
        incomingDays.set(row.date, { ...prev, pypi: row.downloads });
      }
      syncStatus.pypi = 'Synced (PyPI + pypistats)';
    } else if (pypiMeta?.info?.version) {
      syncStatus.pypi = `Releases synced (${pypiMeta.info.version})`;
    } else {
      syncStatus.pypi = 'Cached / Manual';
    }
  }

  // 7. Cargo (crates.io) Metadata, Releases & Daily Downloads
  const cargoName = pkg.channels.cargo?.trim();
  if (cargoName) {
    const encodedCrate = encodeURIComponent(cargoName);
    const [crateMeta, crateDl] = await Promise.all([
      fetchJsonWithTimeout<CratesIoCrateResponse>(
        `https://crates.io/api/v1/crates/${encodedCrate}`,
        7000
      ),
      fetchJsonWithTimeout<CratesIoDownloadsResponse>(
        `https://crates.io/api/v1/crates/${encodedCrate}/downloads`,
        7500
      ),
    ]);

    if (crateMeta?.crate) {
      if (crateMeta.crate.description) description = crateMeta.crate.description;
      if (crateMeta.crate.homepage) homepage = crateMeta.crate.homepage;
      const crateRepo = cleanRepoUrl(crateMeta.crate.repository);
      if (crateRepo) repository = crateRepo;
      const ver = crateMeta.crate.max_stable_version || crateMeta.crate.max_version;
      if (ver) latestVersion = ver;
      if (typeof crateMeta.crate.downloads === 'number') {
        lifetimeDownloads = crateMeta.crate.downloads;
      }

      if (Array.isArray(crateMeta.versions)) {
        const recentCrates = crateMeta.versions
          .filter((v) => !v.yanked && v.num && v.created_at)
          .slice(0, 8);
        const crateBreakdown = [...crateMeta.versions]
          .filter((v) => !v.yanked && Boolean(v.num) && typeof v.downloads === 'number' && (v.downloads ?? 0) > 0)
          .sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0))
          .slice(0, 8)
          .map((v) => ({ version: v.num!, hits: v.downloads ?? 0 }));
        if (crateBreakdown.length > 0) {
          versionBreakdown = crateBreakdown;
        }
        for (const v of recentCrates) {
          if (v.num === latestVersion && v.crate_size && !unpackedSizeKb) {
            unpackedSizeKb = Math.max(1, Math.round(v.crate_size / 1024));
          }
          const key = `cargo:${v.num}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-cargo-${v.num}`,
              version: v.num!,
              date: v.created_at!.slice(0, 10),
              channel: 'cargo',
              tag: v.num === latestVersion ? 'latest' : undefined,
              sizeKb: v.crate_size ? Math.max(1, Math.round(v.crate_size / 1024)) : undefined,
            });
          }
        }
      }
    }

    const dailyMap = new Map<string, number>();
    if (crateDl?.version_downloads?.length) {
      for (const row of crateDl.version_downloads) {
        if (!row.date || typeof row.downloads !== 'number') continue;
        dailyMap.set(row.date, (dailyMap.get(row.date) ?? 0) + row.downloads);
      }
    }
    if (crateDl?.meta?.extra_downloads?.length) {
      for (const row of crateDl.meta.extra_downloads) {
        if (!row.date || typeof row.downloads !== 'number') continue;
        dailyMap.set(row.date, (dailyMap.get(row.date) ?? 0) + row.downloads);
      }
    }

    if (dailyMap.size > 0) {
      const sortedDates = Array.from(dailyMap.keys()).sort();
      for (const day of sortedDates) {
        const prev = incomingDays.get(day) ?? {};
        incomingDays.set(day, { ...prev, cargo: dailyMap.get(day) ?? 0 });
      }
      syncStatus.cargo = `Synced (${sortedDates.length}d)`;
    } else if (crateMeta?.crate) {
      syncStatus.cargo = `Metadata synced (${latestVersion})`;
    } else {
      syncStatus.cargo = 'Cached / Manual';
    }
  }

  // 8. Composer (Packagist) Metadata, Releases & Daily Download Stats
  const composerName = pkg.channels.composer?.trim();
  if (composerName && composerName.includes('/')) {
    const [vendor, pkgSlug] = composerName.split('/');
    const packagist = await fetchJsonWithTimeout<PackagistPackageResponse>(
      `https://packagist.org/packages/${encodeURIComponent(vendor)}/${encodeURIComponent(pkgSlug)}.json`,
      7000
    );

    if (packagist?.package) {
      const p = packagist.package;
      if (p.description) description = p.description;
      const picked = pickLatestComposerVersion(p.versions);
      if (picked.homepage) homepage = picked.homepage;
      if (picked.repository || p.repository) {
        repository = picked.repository || cleanRepoUrl(p.repository);
      }
      if (picked.version) latestVersion = picked.version;
      if (picked.license && !license) license = picked.license;

      for (const rel of picked.entries) {
        const key = `composer:${rel.version}`;
        if (!existingReleaseKeys.has(key)) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-composer-${rel.version}`,
            version: rel.version,
            date: rel.date,
            channel: 'composer',
            tag: rel.version === picked.version ? 'latest' : undefined,
          });
        }
      }

      if (typeof p.downloads?.total === 'number') {
        lifetimeDownloads = p.downloads.total;
      }
      const dailyDl = p.downloads?.daily;
      if (typeof dailyDl === 'number' && dailyDl > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const prev = incomingDays.get(today) ?? {};
        incomingDays.set(today, { ...prev, composer: dailyDl });
        syncStatus.composer = `Synced (${dailyDl.toLocaleString()}/day)`;
      } else {
        syncStatus.composer = `Metadata synced (${latestVersion})`;
      }
    } else {
      syncStatus.composer = 'Cached / Manual';
    }
  }

  // 9. NuGet (.NET) Metadata, Releases & Cumulative Downloads
  const nugetName = pkg.channels.nuget?.trim();
  if (nugetName) {
    const lowerNuget = nugetName.toLowerCase();
    let [searchRes, regIndex] = await Promise.all([
      fetchJsonWithTimeout<NuGetSearchResponse>(
        `https://azuresearch-usnc.nuget.org/query?q=packageid:${encodeURIComponent(nugetName)}&prerelease=false&take=5`,
        6500
      ),
      fetchJsonWithTimeout<NuGetRegistrationIndex>(
        `https://api.nuget.org/v3/registration5-gz-semver2/${encodeURIComponent(lowerNuget)}/index.json`,
        6500
      ),
    ]);
    if (!searchRes?.data?.length) {
      searchRes = await fetchJsonWithTimeout<NuGetSearchResponse>(
        `https://azuresearch-usnc.nuget.org/query?q=packageid:${encodeURIComponent(nugetName)}&prerelease=true&take=5`,
        6500
      );
    }

    const exact =
      searchRes?.data?.find((d) => d.id?.toLowerCase() === lowerNuget) ?? searchRes?.data?.[0];

    if (exact) {
      if (exact.description || exact.summary) description = exact.description || exact.summary || description;
      if (exact.projectUrl) {
        homepage = exact.projectUrl;
        if (!repository) repository = inferRepoFromHomepage(exact.projectUrl);
      }
      if (exact.version) latestVersion = exact.version;
      if (typeof exact.totalDownloads === 'number') {
        const prevTotal = pkg.lifetimeDownloads;
        if (typeof prevTotal === 'number' && exact.totalDownloads > prevTotal) {
          const today = new Date().toISOString().slice(0, 10);
          const prev = incomingDays.get(today) ?? {};
          incomingDays.set(today, { ...prev, nuget: exact.totalDownloads - prevTotal });
        }
        lifetimeDownloads = exact.totalDownloads;
      }
      if (Array.isArray(exact.versions) && exact.versions.length > 0) {
        const nugetBreakdown = [...exact.versions]
          .filter((v): v is { version: string; downloads: number } =>
            Boolean(v.version) && typeof v.downloads === 'number' && v.downloads > 0
          )
          .sort((a, b) => b.downloads - a.downloads)
          .slice(0, 8)
          .map((v) => ({ version: v.version, hits: v.downloads }));
        if (nugetBreakdown.length > 0) {
          versionBreakdown = nugetBreakdown;
        }
      }
    }

    if (regIndex?.items?.length) {
      const lastPage = regIndex.items[regIndex.items.length - 1];
      let pageEntries = lastPage?.items;
      if (!pageEntries && lastPage?.['@id']) {
        const pageData = await fetchJsonWithTimeout<{ items?: NuGetRegistrationEntry[] }>(
          lastPage['@id'],
          5500
        );
        pageEntries = pageData?.items;
      }
      if (Array.isArray(pageEntries)) {
        const recentNuget = [...pageEntries].reverse().slice(0, 8);
        for (const item of recentNuget) {
          const ce = item.catalogEntry;
          if (!ce?.version || !ce.published) continue;
          const sizeKb = ce.packageSize ? Math.max(1, Math.round(ce.packageSize / 1024)) : undefined;
          if (ce.version === latestVersion && sizeKb && !unpackedSizeKb) {
            unpackedSizeKb = sizeKb;
          }
          const key = `nuget:${ce.version}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-nuget-${ce.version}`,
              version: ce.version,
              date: ce.published.slice(0, 10),
              channel: 'nuget',
              tag: ce.version === latestVersion ? 'latest' : undefined,
              sizeKb,
            });
          }
        }
      }
    }

    syncStatus.nuget = exact
      ? `Synced (${(exact.totalDownloads ?? 0).toLocaleString()} lifetime)`
      : 'Cached / Manual';
  }

  // 10. Chocolatey OData v2 Metadata, Releases & Cumulative Downloads
  const chocoName = pkg.channels.choco?.trim();
  if (ecosystem === 'chocolatey' && chocoName) {
    const escaped = chocoName.replace(/'/g, "''");
    const [entries, searchEntries] = await Promise.all([
      fetchODataEntries(
        `https://community.chocolatey.org/api/v2/FindPackagesById()?id='${encodeURIComponent(escaped)}'&$orderby=Published%20desc&$top=10`,
        7500
      ),
      fetchODataEntries(
        `https://community.chocolatey.org/api/v2/Search()?searchTerm='${encodeURIComponent(escaped)}'&$filter=IsLatestVersion&includePrerelease=false&$top=8`,
        7500
      ),
    ]);
    const exactSearch = searchEntries.find(
      (e) => e.id.toLowerCase() === chocoName.toLowerCase()
    );
    const mergedEntries = entries.length > 0 ? entries : exactSearch ? [exactSearch] : [];
    if (mergedEntries.length > 0) {
      const latest = mergedEntries.find((e) => e.isLatest) ?? mergedEntries[0];
      const totalDownloads = exactSearch?.downloadCount ?? latest.downloadCount;
      if (latest.description || exactSearch?.description) {
        description = latest.description || exactSearch?.description || description;
      }
      if (latest.homepage || exactSearch?.homepage) {
        homepage = latest.homepage || exactSearch?.homepage;
      }
      if (latest.repository || exactSearch?.repository) {
        repository = latest.repository || exactSearch?.repository;
      } else if (!repository) {
        repository = inferRepoFromHomepage(homepage);
      }
      if (latest.version || exactSearch?.version) {
        latestVersion = latest.version || exactSearch?.version || latestVersion;
      }
      if ((latest.sizeKb || exactSearch?.sizeKb) && !unpackedSizeKb) {
        unpackedSizeKb = latest.sizeKb || exactSearch?.sizeKb;
      }
      if (typeof totalDownloads === 'number' && totalDownloads > 0) {
        const prevTotal = pkg.lifetimeDownloads;
        if (typeof prevTotal === 'number' && totalDownloads > prevTotal) {
          const today = new Date().toISOString().slice(0, 10);
          const prev = incomingDays.get(today) ?? {};
          incomingDays.set(today, { ...prev, choco: totalDownloads - prevTotal });
        }
        lifetimeDownloads = totalDownloads;
      }

      const chocoBreakdown = mergedEntries
        .filter((e) => typeof e.versionDownloadCount === 'number' && (e.versionDownloadCount ?? 0) > 0)
        .sort((a, b) => (b.versionDownloadCount ?? 0) - (a.versionDownloadCount ?? 0))
        .slice(0, 8)
        .map((e) => ({ version: e.version, hits: e.versionDownloadCount ?? 0 }));
      if (chocoBreakdown.length > 0) {
        versionBreakdown = chocoBreakdown;
      }

      for (const e of mergedEntries.slice(0, 8)) {
        if (!e.published) continue;
        const key = `choco:${e.version}`;
        if (!existingReleaseKeys.has(key)) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-choco-${e.version}`,
            version: e.version,
            date: e.published,
            channel: 'choco',
            tag: e.version === latest.version ? 'latest' : undefined,
            sizeKb: e.sizeKb,
          });
        }
      }
      syncStatus.choco = totalDownloads
        ? `Synced (${totalDownloads.toLocaleString()} lifetime)`
        : `Synced (v${latest.version})`;
    } else {
      syncStatus.choco = 'Cached / Manual';
    }
  }

  // 11. PowerShell Gallery (PSGallery) OData v2 Metadata, Releases & Cumulative Downloads
  const psName = pkg.channels.psgallery?.trim();
  if (ecosystem === 'powershell' && psName) {
    const escaped = psName.replace(/'/g, "''");
    const entries = await fetchODataEntries(
      `https://www.powershellgallery.com/api/v2/FindPackagesById()?id='${encodeURIComponent(escaped)}'&$orderby=Published%20desc&$top=12`,
      7000
    );
    if (entries.length > 0) {
      const latest = entries.find((e) => e.isLatest) ?? entries[0];
      if (latest.description) description = latest.description;
      if (latest.homepage) homepage = latest.homepage;
      if (latest.repository) {
        repository = latest.repository;
      } else if (!repository) {
        repository = inferRepoFromHomepage(homepage);
      }
      if (latest.version) latestVersion = latest.version;
      if (latest.sizeKb && !unpackedSizeKb) unpackedSizeKb = latest.sizeKb;
      if (typeof latest.downloadCount === 'number') {
        const prevTotal = pkg.lifetimeDownloads;
        if (typeof prevTotal === 'number' && latest.downloadCount > prevTotal) {
          const today = new Date().toISOString().slice(0, 10);
          const prev = incomingDays.get(today) ?? {};
          incomingDays.set(today, { ...prev, psgallery: latest.downloadCount - prevTotal });
        }
        lifetimeDownloads = latest.downloadCount;
      }

      const psBreakdown = entries
        .filter((e) => typeof e.versionDownloadCount === 'number' && (e.versionDownloadCount ?? 0) > 0)
        .sort((a, b) => (b.versionDownloadCount ?? 0) - (a.versionDownloadCount ?? 0))
        .slice(0, 8)
        .map((e) => ({ version: e.version, hits: e.versionDownloadCount ?? 0 }));
      if (psBreakdown.length > 0) {
        versionBreakdown = psBreakdown;
      }

      for (const e of entries.slice(0, 8)) {
        if (!e.published) continue;
        const key = `psgallery:${e.version}`;
        if (!existingReleaseKeys.has(key)) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-ps-${e.version}`,
            version: e.version,
            date: e.published,
            channel: 'psgallery',
            tag: e.version === latest.version ? 'latest' : undefined,
            sizeKb: e.sizeKb,
          });
        }
      }
      syncStatus.psgallery = latest.downloadCount
        ? `Synced (${latest.downloadCount.toLocaleString()} lifetime)`
        : `Synced (v${latest.version})`;
    } else {
      syncStatus.psgallery = 'Cached / Manual';
    }
  }

  // 11b. Elixir (Hex.pm)
  const hexName = pkg.channels.hex?.trim();
  if (ecosystem === 'elixir' && hexName) {
    const hexData = await fetchJsonDiagnostic<{
      name?: string;
      latest_version?: string;
      latest_stable_version?: string;
      downloads?: { all?: number; week?: number; day?: number };
      meta?: {
        description?: string;
        licenses?: string[];
        links?: Record<string, string>;
      };
      releases?: Array<{ version?: string; inserted_at?: string; url?: string }>;
    }>(`https://hex.pm/api/packages/${encodeURIComponent(hexName)}`, 7500);

    if (hexData.data) {
      const d = hexData.data;
      if (d.meta?.description) description = d.meta.description;
      if (d.meta?.licenses?.length && !license) license = d.meta.licenses[0];
      const links = d.meta?.links || {};
      const ghOrGl = links.GitHub || links.github || links.GitLab || links.gitlab || links.Repository;
      if (ghOrGl && !repository) repository = ghOrGl;
      if (!homepage) homepage = links.Homepage || links.Website || `https://hex.pm/packages/${hexName}`;
      if (d.latest_stable_version || d.latest_version) {
        latestVersion = d.latest_stable_version || d.latest_version || latestVersion;
      }
      if (typeof d.downloads?.all === 'number') {
        lifetimeDownloads = d.downloads.all;
      }
      if (typeof d.downloads?.day === 'number' && d.downloads.day > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const prev = incomingDays.get(today) ?? {};
        incomingDays.set(today, { ...prev, hex: d.downloads.day });
      }
      for (const rel of (d.releases ?? []).slice(0, 8)) {
        if (!rel.version || !rel.inserted_at) continue;
        const key = `hex:${rel.version}`;
        if (!existingReleaseKeys.has(key)) {
          existingReleaseKeys.add(key);
          newReleases.push({
            id: `${pkg.id}-hex-${rel.version}`,
            version: rel.version,
            date: rel.inserted_at.slice(0, 10),
            channel: 'hex',
            tag: rel.version === latestVersion ? 'latest' : undefined,
          });
        }
      }
      syncStatus.hex = d.downloads?.all
        ? `Synced (${d.downloads.all.toLocaleString()} lifetime)`
        : `Synced (v${latestVersion})`;
    } else if (hexData.error) {
      syncErrors.hex = hexData.error;
      syncStatus.hex = 'Cached / Manual';
    }
  }

  // 11c. Linux Packages (AUR, Flathub, Snap, APT, RPM)
  if (ecosystem === 'linux') {
    const aurName = pkg.channels.aur?.trim();
    if (aurName) {
      const aurRes = await fetchJsonDiagnostic<{
        results?: Array<{
          Name?: string;
          Version?: string;
          Description?: string;
          URL?: string;
          NumVotes?: number;
          Popularity?: number;
          LastModified?: number;
        }>;
      }>(`https://aur.archlinux.org/rpc/v5/info?arg[]=${encodeURIComponent(aurName)}`, 7500);
      const item = aurRes.data?.results?.[0];
      if (item) {
        if (item.Description) description = item.Description;
        if (item.URL && !homepage) homepage = item.URL;
        if (item.Version) latestVersion = item.Version;
        if (typeof item.NumVotes === 'number') {
          lifetimeDownloads = lifetimeDownloads ?? item.NumVotes;
        }
        if (item.LastModified) {
          const dStr = new Date(item.LastModified * 1000).toISOString().slice(0, 10);
          const key = `aur:${latestVersion}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-aur-${latestVersion}`,
              version: latestVersion,
              date: dStr,
              channel: 'aur',
              tag: 'latest',
            });
          }
        }
        syncStatus.aur = `Synced (${item.NumVotes ?? 0} votes)`;
      } else if (aurRes.error) {
        syncErrors.aur = aurRes.error;
      }
    }

    const flathubId = pkg.channels.flathub?.trim();
    if (flathubId) {
      const [metaRes, statsRes] = await Promise.all([
        fetchJsonDiagnostic<{
          summary?: string;
          urls?: { homepage?: string; vcs_browser?: string };
          releases?: Array<{ version?: string; timestamp?: number }>;
        }>(`https://flathub.org/api/v2/appstream/${encodeURIComponent(flathubId)}`, 7500),
        fetchJsonDiagnostic<{
          installs_total?: number;
          installs_last_month?: number;
          installs_per_day?: Record<string, number>;
        }>(`https://flathub.org/api/v2/stats/${encodeURIComponent(flathubId)}`, 7500),
      ]);
      if (metaRes.data) {
        if (metaRes.data.summary) description = metaRes.data.summary;
        if (metaRes.data.urls?.homepage && !homepage) homepage = metaRes.data.urls.homepage;
        if (metaRes.data.urls?.vcs_browser && !repository) repository = metaRes.data.urls.vcs_browser;
        const rel = metaRes.data.releases?.[0];
        if (rel?.version) latestVersion = rel.version;
        if (rel?.version && rel.timestamp) {
          const dStr = new Date(rel.timestamp * 1000).toISOString().slice(0, 10);
          const key = `flathub:${rel.version}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-flathub-${rel.version}`,
              version: rel.version,
              date: dStr,
              channel: 'flathub',
              tag: 'latest',
            });
          }
        }
      }
      if (statsRes.data) {
        if (typeof statsRes.data.installs_total === 'number') {
          lifetimeDownloads = statsRes.data.installs_total;
        }
        if (statsRes.data.installs_per_day) {
          for (const [day, count] of Object.entries(statsRes.data.installs_per_day)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
            const prev = incomingDays.get(day) ?? {};
            incomingDays.set(day, { ...prev, flathub: count });
          }
        }
        syncStatus.flathub = `Synced (${(statsRes.data.installs_total ?? 0).toLocaleString()} installs)`;
      } else if (metaRes.error || statsRes.error) {
        syncErrors.flathub = metaRes.error || statsRes.error;
      }
    }

    const snapName = pkg.channels.snap?.trim();
    if (snapName) {
      const snapRes = await fetchJsonDiagnostic<{
        snap?: { summary?: string; website?: string; license?: string };
        'channel-map'?: Array<{ version?: string; 'released-at'?: string }>;
      }>(`https://api.snapcraft.io/v2/snaps/info/${encodeURIComponent(snapName)}`, 7500);
      if (snapRes.data?.snap) {
        if (snapRes.data.snap.summary) description = snapRes.data.snap.summary;
        if (snapRes.data.snap.website && !homepage) homepage = snapRes.data.snap.website;
        if (snapRes.data.snap.license && !license) license = snapRes.data.snap.license;
        const ch0 = snapRes.data['channel-map']?.[0];
        if (ch0?.version) latestVersion = ch0.version;
        if (ch0?.version && ch0['released-at']) {
          const key = `snap:${ch0.version}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-snap-${ch0.version}`,
              version: ch0.version,
              date: ch0['released-at'].slice(0, 10),
              channel: 'snap',
              tag: 'latest',
            });
          }
        }
        syncStatus.snap = `Synced (v${latestVersion})`;
      } else if (snapRes.error) {
        syncErrors.snap = snapRes.error;
      }
    }

    const aptName = pkg.channels.apt?.trim();
    if (aptName) {
      const aptRes = await fetchJsonDiagnostic<{
        versions?: Array<{ version?: string; suites?: string[] }>;
      }>(`https://sources.debian.org/api/src/${encodeURIComponent(aptName)}/`, 7500);
      const latestApt = aptRes.data?.versions?.[0];
      if (latestApt?.version) {
        latestVersion = latestApt.version;
        syncStatus.apt = `Synced (Debian ${latestApt.suites?.[0] ?? 'stable'})`;
      } else if (aptRes.error) {
        syncErrors.apt = aptRes.error;
      }
    }

    const rpmName = pkg.channels.rpm?.trim();
    if (rpmName) {
      const rpmRes = await fetchJsonDiagnostic<{
        description?: string;
        full_url?: string;
        date_modified?: string;
      }>(`https://src.fedoraproject.org/api/0/${encodeURIComponent(rpmName)}`, 7500);
      if (rpmRes.data) {
        if (rpmRes.data.description) description = rpmRes.data.description;
        if (rpmRes.data.full_url && !homepage) homepage = rpmRes.data.full_url;
        syncStatus.rpm = 'Synced (Fedora)';
      } else if (rpmRes.error) {
        syncErrors.rpm = rpmRes.error;
      }
    }
  }

  // 11d. Unified GitHub & GitLab Packages
  if (ecosystem === 'packages') {
    const ghPkgSpec = pkg.channels.github?.trim();
    if (ghPkgSpec) {
      const parts = ghPkgSpec.split('/').filter(Boolean);
      const owner = parts[0];
      const pkgType = parts.length >= 3 ? parts[1] : 'container';
      const pkgSlug = parts.length >= 3 ? parts.slice(2).join('/') : (parts[1] ?? pkg.name);
      if (owner && pkgSlug) {
        const userUrl = `https://api.github.com/users/${encodeURIComponent(owner)}/packages/${encodeURIComponent(pkgType)}/${encodeURIComponent(pkgSlug)}`;
        const orgUrl = `https://api.github.com/orgs/${encodeURIComponent(owner)}/packages/${encodeURIComponent(pkgType)}/${encodeURIComponent(pkgSlug)}`;
        let ghPkgRes = await fetchJsonDiagnostic<{
          html_url?: string;
          version_count?: number;
          updated_at?: string;
          repository?: { html_url?: string; description?: string };
        }>(userUrl, 7000);
        if (!ghPkgRes.data) {
          ghPkgRes = await fetchJsonDiagnostic(orgUrl, 7000);
        }
        if (ghPkgRes.data) {
          if (ghPkgRes.data.html_url && !homepage) homepage = ghPkgRes.data.html_url;
          if (ghPkgRes.data.repository?.html_url && !repository) {
            repository = ghPkgRes.data.repository.html_url;
          }
          if (ghPkgRes.data.repository?.description) {
            description = ghPkgRes.data.repository.description;
          }
          syncStatus.github = `Synced (${ghPkgRes.data.version_count ?? 0} versions)`;
        } else if (ghPkgRes.error) {
          syncErrors.github = ghPkgRes.error;
        }
      }
    }

    const glPkgSpec = pkg.channels.gitlab?.trim();
    if (glPkgSpec) {
      const [projectPath, explicitPkg] = glPkgSpec.split('#');
      const targetPkgName = (explicitPkg || pkg.name).trim();
      const glUrl = `https://gitlab.com/api/v4/projects/${encodeURIComponent(projectPath)}/packages?package_name=${encodeURIComponent(targetPkgName)}&per_page=8&sort=desc`;
      const glRes = await fetchJsonDiagnostic<
        Array<{
          id?: number;
          name?: string;
          version?: string;
          package_type?: string;
          created_at?: string;
          _links?: { web_path?: string };
        }>
      >(glUrl, 7500);
      if (glRes.data && glRes.data.length > 0) {
        const latestGl = glRes.data[0];
        if (latestGl.version) latestVersion = latestGl.version;
        if (latestGl._links?.web_path && !homepage) {
          homepage = `https://gitlab.com${latestGl._links.web_path}`;
        }
        for (const item of glRes.data) {
          if (!item.version || !item.created_at) continue;
          const key = `gitlab:${item.version}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-gl-${item.version}`,
              version: item.version,
              date: item.created_at.slice(0, 10),
              channel: 'gitlab',
              tag: item.version === latestVersion ? 'latest' : undefined,
            });
          }
        }
        syncStatus.gitlab = `Synced (${latestGl.package_type ?? 'package'})`;
      } else if (glRes.error) {
        syncErrors.gitlab = glRes.error;
      }
    }
  }

  // 11e. Docker Hub Repository & Tags
  const dockerSlug = pkg.channels.dockerhub?.trim();
  if (ecosystem === 'docker' && dockerSlug) {
    const normalizedDocker = dockerSlug.includes('/') ? dockerSlug : `library/${dockerSlug}`;
    const [ns, repo] = normalizedDocker.split('/');
    if (ns && repo) {
      const [repoRes, tagsRes] = await Promise.all([
        fetchJsonDiagnostic<{
          description?: string;
          pull_count?: number;
          star_count?: number;
          last_updated?: string;
        }>(`https://hub.docker.com/v2/repositories/${encodeURIComponent(ns)}/${encodeURIComponent(repo)}/`, 7500),
        fetchJsonDiagnostic<{
          results?: Array<{ name?: string; last_updated?: string; full_size?: number }>;
        }>(`https://hub.docker.com/v2/repositories/${encodeURIComponent(ns)}/${encodeURIComponent(repo)}/tags/?page_size=8`, 7500),
      ]);

      if (repoRes.data) {
        if (repoRes.data.description) description = repoRes.data.description;
        if (typeof repoRes.data.pull_count === 'number') {
          lifetimeDownloads = repoRes.data.pull_count;
        }
        if (!homepage) homepage = `https://hub.docker.com/r/${ns}/${repo}`;
        syncStatus.dockerhub = `Synced (${(repoRes.data.pull_count ?? 0).toLocaleString()} pulls)`;
      } else if (repoRes.error) {
        syncErrors.dockerhub = repoRes.error;
      }

      if (tagsRes.data?.results?.length) {
        const nonLatest = tagsRes.data.results.find((t) => t.name && t.name !== 'latest') ?? tagsRes.data.results[0];
        if (nonLatest?.name) latestVersion = nonLatest.name;
        for (const tag of tagsRes.data.results) {
          if (!tag.name || !tag.last_updated) continue;
          const key = `dockerhub:${tag.name}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-dh-${tag.name}`,
              version: tag.name,
              date: tag.last_updated.slice(0, 10),
              channel: 'dockerhub',
              tag: tag.name === latestVersion ? 'latest' : undefined,
              sizeKb: tag.full_size ? Math.max(1, Math.round(tag.full_size / 1024)) : undefined,
            });
          }
        }
      }
    }
  }

  // 11f. VS Code Marketplace & Open VSX
  if (ecosystem === 'vscode') {
    const vscExt = pkg.channels.vscode?.trim();
    if (vscExt) {
      const vscRes = await postJsonWithFallback<{
        results?: Array<{
          extensions?: Array<{
            displayName?: string;
            shortDescription?: string;
            versions?: Array<{ version?: string; lastUpdated?: string }>;
            statistics?: Array<{ statisticName?: string; value?: number }>;
          }>;
        }>;
      }>(
        'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery?api-version=7.1-preview.1',
        {
          filters: [{ criteria: [{ filterType: 7, value: vscExt }] }],
          flags: 0x192,
        },
        7500
      );
      const ext = vscRes?.results?.[0]?.extensions?.[0];
      if (ext) {
        if (ext.shortDescription) description = ext.shortDescription;
        const ver0 = ext.versions?.[0];
        if (ver0?.version) latestVersion = ver0.version;
        const installs = ext.statistics?.find((s) => s.statisticName === 'install')?.value;
        if (typeof installs === 'number') {
          lifetimeDownloads = installs;
        }
        if (!homepage) {
          homepage = `https://marketplace.visualstudio.com/items?itemName=${encodeURIComponent(vscExt)}`;
        }
        if (ver0?.version && ver0.lastUpdated) {
          const key = `vscode:${ver0.version}`;
          if (!existingReleaseKeys.has(key)) {
            existingReleaseKeys.add(key);
            newReleases.push({
              id: `${pkg.id}-vsc-${ver0.version}`,
              version: ver0.version,
              date: ver0.lastUpdated.slice(0, 10),
              channel: 'vscode',
              tag: 'latest',
            });
          }
        }
        syncStatus.vscode = installs
          ? `Synced (${Math.round(installs).toLocaleString()} installs)`
          : `Synced (v${latestVersion})`;
      } else {
        syncStatus.vscode = 'Cached / Manual';
      }
    }

    const openVsxExt = pkg.channels.openvsx?.trim();
    if (openVsxExt) {
      const sep = openVsxExt.includes('/') ? '/' : '.';
      const [pub, name] = openVsxExt.split(sep);
      if (pub && name) {
        const ovxRes = await fetchJsonDiagnostic<{
          version?: string;
          description?: string;
          downloadCount?: number;
          timestamp?: string;
          license?: string;
          homepage?: string;
          repository?: string;
        }>(`https://open-vsx.org/api/${encodeURIComponent(pub)}/${encodeURIComponent(name)}`, 7500);
        if (ovxRes.data) {
          const d = ovxRes.data;
          if (d.description && !description) description = d.description;
          if (d.version) latestVersion = d.version;
          if (d.license && !license) license = d.license;
          if (d.homepage && !homepage) homepage = d.homepage;
          if (d.repository && !repository) repository = d.repository;
          if (typeof d.downloadCount === 'number') {
            lifetimeDownloads = lifetimeDownloads ?? d.downloadCount;
          }
          if (d.version && d.timestamp) {
            const key = `openvsx:${d.version}`;
            if (!existingReleaseKeys.has(key)) {
              existingReleaseKeys.add(key);
              newReleases.push({
                id: `${pkg.id}-ovx-${d.version}`,
                version: d.version,
                date: d.timestamp.slice(0, 10),
                channel: 'openvsx',
                tag: 'latest',
              });
            }
          }
          syncStatus.openvsx = `Synced (${(d.downloadCount ?? 0).toLocaleString()} downloads)`;
        } else if (ovxRes.error) {
          syncErrors.openvsx = ovxRes.error;
        }
      }
    }
  }

  // 12. GitHub / GitLab Repository Health & Release Changelogs
  if (repository) {
    const ghMatch = repository.match(/github\.com\/([^/]+\/[^/#?]+)/i);
    const glMatch = repository.match(/gitlab\.com\/(.+?)(?:\/-\/|#|\?|$)/i);
    const fallbackChannel = primaryChannelForEcosystem(ecosystem);

    if (ghMatch?.[1]) {
      const repoSlug = ghMatch[1].replace(/\.git$/, '');
      const [ghRepo, ghReleases] = await Promise.all([
        fetchJsonWithTimeout<{
          stargazers_count?: number;
          forks_count?: number;
          open_issues_count?: number;
          pushed_at?: string;
          archived?: boolean;
          license?: { spdx_id?: string };
        }>(`https://api.github.com/repos/${repoSlug}`, 5000),
        fetchJsonWithTimeout<
          Array<{ tag_name?: string; published_at?: string; name?: string; body?: string }>
        >(`https://api.github.com/repos/${repoSlug}/releases?per_page=8`, 5000),
      ]);

      if (ghRepo && typeof ghRepo.stargazers_count === 'number') {
        repoHealth = {
          provider: 'github',
          stars: ghRepo.stargazers_count,
          forks: ghRepo.forks_count ?? 0,
          openIssues: ghRepo.open_issues_count ?? 0,
          pushedAt: ghRepo.pushed_at?.slice(0, 10),
          archived: Boolean(ghRepo.archived),
          license:
            ghRepo.license?.spdx_id && ghRepo.license.spdx_id !== 'NOASSERTION'
              ? ghRepo.license.spdx_id
              : undefined,
        };
        if (!license && repoHealth.license) license = repoHealth.license;
      }

      if (Array.isArray(ghReleases)) {
        const notesByVer = new Map<string, string>();
        for (const r of ghReleases) {
          if (!r.tag_name) continue;
          const ver = r.tag_name.replace(/^v/i, '');
          const snippet = (r.body || r.name || '')
            .replace(/\r?\n+/g, ' ')
            .replace(/[#*`]/g, '')
            .trim()
            .slice(0, 180);
          if (snippet) notesByVer.set(ver, snippet);

          if (r.published_at && newReleases.length <= 2) {
            const key = `${fallbackChannel}:${ver}`;
            if (!existingReleaseKeys.has(key)) {
              existingReleaseKeys.add(key);
              newReleases.push({
                id: `${pkg.id}-gh-${ver}`,
                version: ver,
                date: r.published_at.slice(0, 10),
                channel: fallbackChannel,
                notes: snippet || r.name || undefined,
              });
            }
          }
        }
        // Enrich existing registry releases with changelog notes if missing
        for (const rel of newReleases) {
          const note = notesByVer.get(rel.version);
          if (note && (!rel.notes || rel.notes === 'Added to PkgPulse tracker')) {
            rel.notes = note;
          }
        }
      }
    } else if (glMatch?.[1]) {
      const glPath = encodeURIComponent(glMatch[1].replace(/\/$/, '').replace(/\.git$/, ''));
      const [glProject, glReleases] = await Promise.all([
        fetchJsonWithTimeout<{
          star_count?: number;
          forks_count?: number;
          open_issues_count?: number;
          last_activity_at?: string;
          archived?: boolean;
        }>(`https://gitlab.com/api/v4/projects/${glPath}`, 5000),
        fetchJsonWithTimeout<
          Array<{ tag_name?: string; released_at?: string; name?: string; description?: string }>
        >(`https://gitlab.com/api/v4/projects/${glPath}/releases?per_page=8`, 5000),
      ]);

      if (glProject && typeof glProject.star_count === 'number') {
        repoHealth = {
          provider: 'gitlab',
          stars: glProject.star_count,
          forks: glProject.forks_count ?? 0,
          openIssues: glProject.open_issues_count ?? 0,
          pushedAt: glProject.last_activity_at?.slice(0, 10),
          archived: Boolean(glProject.archived),
        };
      }

      if (Array.isArray(glReleases)) {
        const notesByVer = new Map<string, string>();
        for (const r of glReleases) {
          if (!r.tag_name) continue;
          const ver = r.tag_name.replace(/^v/i, '');
          const snippet = (r.description || r.name || '')
            .replace(/\r?\n+/g, ' ')
            .replace(/[#*`]/g, '')
            .trim()
            .slice(0, 180);
          if (snippet) notesByVer.set(ver, snippet);

          if (r.released_at && newReleases.length <= 2) {
            const key = `${fallbackChannel}:${ver}`;
            if (!existingReleaseKeys.has(key)) {
              existingReleaseKeys.add(key);
              newReleases.push({
                id: `${pkg.id}-gl-${ver}`,
                version: ver,
                date: r.released_at.slice(0, 10),
                channel: fallbackChannel,
                notes: snippet || r.name || undefined,
              });
            }
          }
        }
        for (const rel of newReleases) {
          const note = notesByVer.get(rel.version);
          if (note && (!rel.notes || rel.notes === 'Added to PkgPulse tracker')) {
            rel.notes = note;
          }
        }
      }
    }
  }

  // 13. OSV.dev Security Advisory Check
  const osvEco = osvEcosystemForPkg(ecosystem);
  const osvPkgName =
    (ecosystem === 'javascript' ? npmName : pkg.channels[primaryChannelForEcosystem(ecosystem)]) || pkg.name;
  if (osvEco && osvPkgName && latestVersion && latestVersion !== '0.0.0' && latestVersion !== '0.1.0') {
    const osvRes = await postJsonWithFallback<{ vulns?: OsvVulnRaw[] }>(
      'https://api.osv.dev/v1/query',
      {
        package: { name: osvPkgName, ecosystem: osvEco },
        version: latestVersion,
      },
      5500
    );
    if (osvRes) {
      const vulns = Array.isArray(osvRes.vulns) ? osvRes.vulns : [];
      advisories = vulns.slice(0, 8).map((v) => {
        const fixedEvent = v.affected?.[0]?.ranges?.[0]?.events?.find((ev) => ev.fixed);
        return {
          id: v.id || 'OSV',
          summary: v.summary || v.details?.slice(0, 140) || 'Security advisory reported',
          severity: mapOsvSeverity(v),
          fixedIn: fixedEvent?.fixed,
          url: v.references?.find((ref) => ref.url)?.url || `https://osv.dev/vulnerability/${encodeURIComponent(v.id || '')}`,
        };
      });
    }
  }

  const { hotSeries } = await upsertPackageArchive(pkg.id, incomingDays, pkg.dailySeries, {
    npmCreatedAt,
    npmBackfilledTo: npmFetchedStart,
  });

  const hasRealReleases = newReleases.some((r) => r.notes !== 'Added to PkgPulse tracker');
  const cleanedReleases = hasRealReleases
    ? newReleases.filter((r) => r.notes !== 'Added to PkgPulse tracker')
    : newReleases;
  const sortedReleases = cleanedReleases
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 40);

  return sanitizePackageRecord({
    ...pkg,
    ecosystem,
    description,
    homepage,
    repository,
    latestVersion,
    unpackedSizeKb,
    lifetimeDownloads,
    deprecated,
    license,
    repoHealth,
    bundleMetrics,
    advisories,
    versionBreakdown,
    dailySeries: hotSeries,
    releases: sortedReleases,
    lastSyncedAt: new Date().toISOString(),
    syncSource: 'live',
    syncStatus,
    ...(Object.keys(syncErrors).length > 0 ? { syncErrors } : {}),
  });
}

export interface NpmBackfillProgress {
  fetchedChunks: number;
  estimatedTotalChunks: number;
  earliestReached: string;
  daysAdded: number;
}

export interface NpmBackfillResult {
  updatedPkg: PackageRecord;
  meta: HistoryArchiveMeta | null;
  daysAdded: number;
  completed: boolean;
  stoppedReason?: 'aborted' | 'rate-limited' | 'no-npm-channel' | 'up-to-date';
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const NPM_STATS_EPOCH = '2015-01-10';

/**
 * Walks backward in 500-day chunks from the earliest known npm point down to
 * max('2015-01-10', npmCreatedAt), persisting each chunk into IndexedDB cold archive
 * without altering other channels on those same dates.
 */
export async function backfillNpmHistory(
  pkg: PackageRecord,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (progress: NpmBackfillProgress) => void;
  }
): Promise<NpmBackfillResult> {
  const eco = inferEcosystem(pkg);
  const rawNpmName = eco === 'javascript' ? pkg.channels.npm?.trim() : undefined;
  const npmName = rawNpmName
    ? fromJsrNpmCompat(rawNpmName) || normalizeJsScopeInput(rawNpmName)
    : undefined;

  if (!npmName) {
    return {
      updatedPkg: pkg,
      meta: await getPackageArchiveMeta(pkg.id),
      daysAdded: 0,
      completed: true,
      stoppedReason: 'no-npm-channel',
    };
  }

  const encoded = encodeURIComponent(npmName);
  let meta = await getPackageArchiveMeta(pkg.id);
  let npmCreatedAt = meta?.npmCreatedAt;

  if (!npmCreatedAt && !opts?.signal?.aborted) {
    const regMeta = await fetchJsonWithTimeout<NpmRegistryResponse>(
      `https://registry.npmjs.org/${encoded}`,
      7000
    );
    if (regMeta?.time?.created) {
      npmCreatedAt = regMeta.time.created.slice(0, 10);
    }
  }

  const floorDate =
    npmCreatedAt && npmCreatedAt > NPM_STATS_EPOCH ? npmCreatedAt : NPM_STATS_EPOCH;

  const hotNpmEarliest = pkg.dailySeries
    .filter((pt) => (pt.npm || 0) > 0)
    .map((pt) => pt.date)
    .sort()[0];

  const anchorDate = meta?.npmBackfilledTo ?? hotNpmEarliest;
  let cursorEnd = anchorDate ? addDaysIso(anchorDate, -1) : new Date().toISOString().slice(0, 10);

  if (cursorEnd < floorDate) {
    return {
      updatedPkg: pkg,
      meta,
      daysAdded: 0,
      completed: true,
      stoppedReason: 'up-to-date',
    };
  }

  const spanDays = Math.max(
    1,
    Math.ceil((Date.parse(`${cursorEnd}T00:00:00Z`) - Date.parse(`${floorDate}T00:00:00Z`)) / 86400000) + 1
  );
  const estimatedTotalChunks = Math.max(1, Math.ceil(spanDays / 500));

  let currentHot = pkg.dailySeries;
  let fetchedChunks = 0;
  let totalDaysAdded = 0;

  while (cursorEnd >= floorDate) {
    if (opts?.signal?.aborted) {
      return {
        updatedPkg: sanitizePackageRecord({ ...pkg, dailySeries: currentHot }),
        meta,
        daysAdded: totalDaysAdded,
        completed: false,
        stoppedReason: 'aborted',
      };
    }

    const rawChunkStart = addDaysIso(cursorEnd, -499);
    const chunkStart = rawChunkStart < floorDate ? floorDate : rawChunkStart;
    const url = `https://api.npmjs.org/downloads/range/${chunkStart}:${cursorEnd}/${encoded}`;

    const res = await fetchWithFallback(url, 'application/json', 9500);
    if (!res) {
      return {
        updatedPkg: sanitizePackageRecord({ ...pkg, dailySeries: currentHot }),
        meta,
        daysAdded: totalDaysAdded,
        completed: false,
        stoppedReason: 'rate-limited',
      };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        updatedPkg: sanitizePackageRecord({ ...pkg, dailySeries: currentHot }),
        meta,
        daysAdded: totalDaysAdded,
        completed: false,
        stoppedReason: 'rate-limited',
      };
    }

    const patch = new Map<string, Partial<DailyMetricPoint>>();
    let chunkRows = 0;
    if (res.ok) {
      try {
        const parsed = (await res.json()) as NpmDownloadRangeResponse;
        if (Array.isArray(parsed?.downloads)) {
          for (const row of parsed.downloads) {
            if (!row.day || typeof row.downloads !== 'number') continue;
            patch.set(row.day, { npm: row.downloads });
            chunkRows += 1;
          }
        }
      } catch {
        // Malformed payload: keep archive intact and stop gracefully
        return {
          updatedPkg: sanitizePackageRecord({ ...pkg, dailySeries: currentHot }),
          meta,
          daysAdded: totalDaysAdded,
          completed: false,
          stoppedReason: 'rate-limited',
        };
      }
    }

    const writeRes = await upsertPackageArchive(pkg.id, patch, currentHot, {
      npmCreatedAt,
      npmBackfilledTo: chunkStart,
    });
    currentHot = writeRes.hotSeries;
    meta = writeRes.meta;
    fetchedChunks += 1;
    totalDaysAdded += chunkRows;

    opts?.onProgress?.({
      fetchedChunks,
      estimatedTotalChunks,
      earliestReached: chunkStart,
      daysAdded: totalDaysAdded,
    });

    if (chunkStart <= floorDate) break;
    cursorEnd = addDaysIso(chunkStart, -1);

    const keepGoing = await sleepAbortable(450, opts?.signal);
    if (!keepGoing) {
      return {
        updatedPkg: sanitizePackageRecord({ ...pkg, dailySeries: currentHot }),
        meta,
        daysAdded: totalDaysAdded,
        completed: false,
        stoppedReason: 'aborted',
      };
    }
  }

  return {
    updatedPkg: sanitizePackageRecord({
      ...pkg,
      dailySeries: currentHot,
      lastSyncedAt: new Date().toISOString(),
    }),
    meta,
    daysAdded: totalDaysAdded,
    completed: true,
  };
}

