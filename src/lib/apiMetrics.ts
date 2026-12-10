import type {
  ApiDailyBucket,
  ApiHitEvent,
  ApiMetricsBundle,
  ApiTransport,
} from './types';

const LS_API_METRICS_KEY = 'pkgpulse:api-metrics:v1';
const MAX_LOGS = 250;
const MAX_DAYS = 30;

const EMPTY_BUNDLE = (): ApiMetricsBundle => ({
  totalHits: 0,
  totalOk: 0,
  totalErrors: 0,
  recentLogs: [],
  dailyBuckets: [],
  providerStats: {},
});

let memoryCache: ApiMetricsBundle | null = null;
const listeners = new Set<(bundle: ApiMetricsBundle) => void>();

/**
 * Classifies an upstream API URL into a human-readable registry/provider name, host, and truncated path.
 *
 * @param rawUrl - Full upstream URL.
 * @returns Provider label, lowercase hostname, and truncated path+query string.
 */
export function classifyApiProvider(rawUrl: string): {
  provider: string;
  host: string;
  path: string;
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = `${parsed.pathname}${parsed.search}`.slice(0, 120);

    if (host.includes('npmjs.org')) return { provider: 'npm', host, path };
    if (host.includes('jsdelivr.net') || host.includes('jsdelivr.com')) {
      return { provider: 'jsDelivr', host, path };
    }
    if (host === 'jsr.io' || host === 'npm.jsr.io') return { provider: 'JSR', host, path };
    if (host === 'unpkg.com') return { provider: 'UMD / unpkg', host, path };
    if (host === 'bundlephobia.com') return { provider: 'Bundlephobia', host, path };
    if (host.includes('rubygems.org')) return { provider: 'RubyGems', host, path };
    if (host.includes('bestgems.org')) return { provider: 'BestGems', host, path };
    if (host === 'pypi.org') return { provider: 'PyPI', host, path };
    if (host.includes('pypistats.org')) return { provider: 'PyPIStats', host, path };
    if (host.includes('crates.io')) return { provider: 'Cargo', host, path };
    if (host.includes('packagist.org')) return { provider: 'Packagist', host, path };
    if (host.includes('nuget.org')) return { provider: 'NuGet', host, path };
    if (host.includes('chocolatey.org')) return { provider: 'Chocolatey', host, path };
    if (host.includes('powershellgallery.com')) return { provider: 'PSGallery', host, path };
    if (host.includes('osv.dev')) return { provider: 'OSV.dev', host, path };
    if (host.includes('github.com')) return { provider: 'GitHub', host, path };
    if (host.includes('gitlab.com')) return { provider: 'GitLab', host, path };
    return { provider: host, host, path };
  } catch {
    return { provider: 'Other', host: 'local', path: rawUrl.slice(0, 80) };
  }
}

/**
 * Loads the persisted {@link ApiMetricsBundle} from memory cache or `localStorage`.
 *
 * @returns Current {@link ApiMetricsBundle}.
 */
export function loadApiMetrics(): ApiMetricsBundle {
  if (memoryCache) return memoryCache;
  if (typeof localStorage === 'undefined') {
    memoryCache = EMPTY_BUNDLE();
    return memoryCache;
  }
  try {
    const raw = localStorage.getItem(LS_API_METRICS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ApiMetricsBundle>;
      memoryCache = {
        totalHits: parsed.totalHits ?? 0,
        totalOk: parsed.totalOk ?? 0,
        totalErrors: parsed.totalErrors ?? 0,
        recentLogs: Array.isArray(parsed.recentLogs) ? parsed.recentLogs : [],
        dailyBuckets: Array.isArray(parsed.dailyBuckets) ? parsed.dailyBuckets : [],
        providerStats: parsed.providerStats ?? {},
      };
      return memoryCache;
    }
  } catch {
    // ignore storage errors
  }
  memoryCache = EMPTY_BUNDLE();
  return memoryCache;
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function flushPersistAndNotify(bundle: ApiMetricsBundle) {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  memoryCache = bundle;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LS_API_METRICS_KEY, JSON.stringify(bundle));
    } catch {
      // ignore quota errors
    }
  }
  for (const cb of listeners) {
    try {
      cb(bundle);
    } catch {
      // ignore listener errors
    }
  }
}

function persistAndNotify(bundle: ApiMetricsBundle, immediate = false) {
  memoryCache = bundle;
  if (immediate) {
    flushPersistAndNotify(bundle);
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    flushPersistAndNotify(memoryCache ?? bundle);
  }, 600);
}

/**
 * Subscribes a listener to {@link ApiMetricsBundle} updates and immediately invokes it with the current bundle.
 *
 * @param cb - Listener callback.
 * @returns Unsubscribe function.
 */
export function subscribeApiMetrics(cb: (bundle: ApiMetricsBundle) => void): () => void {
  listeners.add(cb);
  cb(loadApiMetrics());
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Resets all recorded API hit metrics in memory and `localStorage`, notifying subscribers immediately.
 */
export function clearApiMetrics(): void {
  persistAndNotify(EMPTY_BUNDLE(), true);
}

/**
 * Records a single browser-side upstream API hit, updating recent logs, daily buckets, and provider stats.
 *
 * @param params - Hit metadata (`url`, `method`, `transport`, `status`, `durationMs`).
 */
export function recordApiHit(params: {
  url: string;
  method: 'GET' | 'POST';
  transport: ApiTransport;
  status: number;
  durationMs: number;
}): void {
  if (typeof window === 'undefined') return;
  const current = loadApiMetrics();
  const { provider, host, path } = classifyApiProvider(params.url);
  const now = new Date();
  const timestamp = now.toISOString();
  const date = timestamp.slice(0, 10);
  const ok = params.status >= 200 && params.status < 400;
  const durationMs = Math.max(1, Math.round(params.durationMs));

  const event: ApiHitEvent = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    date,
    provider,
    host,
    path,
    method: params.method,
    transport: params.transport,
    status: params.status,
    ok,
    durationMs,
  };

  const recentLogs = [event, ...current.recentLogs].slice(0, MAX_LOGS);

  const bucketsMap = new Map<string, ApiDailyBucket>();
  for (const b of current.dailyBuckets) {
    bucketsMap.set(b.date, {
      date: b.date,
      total: b.total,
      okCount: b.okCount,
      errCount: b.errCount,
      byProvider: { ...b.byProvider },
      byTransport: {
        direct: b.byTransport?.direct ?? 0,
        'local-proxy': b.byTransport?.['local-proxy'] ?? 0,
        'cors-relay': b.byTransport?.['cors-relay'] ?? 0,
      },
    });
  }

  const bucket = bucketsMap.get(date) ?? {
    date,
    total: 0,
    okCount: 0,
    errCount: 0,
    byProvider: {},
    byTransport: { direct: 0, 'local-proxy': 0, 'cors-relay': 0 },
  };
  bucket.total += 1;
  if (ok) bucket.okCount += 1;
  else bucket.errCount += 1;
  bucket.byProvider[provider] = (bucket.byProvider[provider] ?? 0) + 1;
  bucket.byTransport[params.transport] = (bucket.byTransport[params.transport] ?? 0) + 1;
  bucketsMap.set(date, bucket);

  const dailyBuckets = Array.from(bucketsMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_DAYS);

  const prevProv = current.providerStats[provider] ?? {
    provider,
    hits: 0,
    ok: 0,
    errors: 0,
    totalMs: 0,
    lastStatus: params.status,
    lastHitAt: timestamp,
  };

  const providerStats = {
    ...current.providerStats,
    [provider]: {
      provider,
      hits: prevProv.hits + 1,
      ok: prevProv.ok + (ok ? 1 : 0),
      errors: prevProv.errors + (ok ? 0 : 1),
      totalMs: prevProv.totalMs + durationMs,
      lastStatus: params.status,
      lastHitAt: timestamp,
    },
  };

  persistAndNotify({
    totalHits: current.totalHits + 1,
    totalOk: current.totalOk + (ok ? 1 : 0),
    totalErrors: current.totalErrors + (ok ? 0 : 1),
    recentLogs,
    dailyBuckets,
    providerStats,
  });
}
