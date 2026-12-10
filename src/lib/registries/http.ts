import { recordApiHit } from '../apiMetrics.ts';

const CORS_BLOCKED_HOSTS = new Set<string>([
  'community.chocolatey.org',
  'www.powershellgallery.com',
  'bestgems.org',
  'pypistats.org',
  'bundlephobia.com',
]);

let localProxyAvailable: boolean | null = null;

/** Result returned by {@link fetchJsonDiagnostic} including HTTP status and error label. */
export interface FetchDiagnosticResult<T> {
  data: T | null;
  status: number;
  error?: string;
}

/**
 * Determines whether a target URL requires routing through `/api/proxy` or a public CORS relay
 * when called from a browser environment.
 *
 * @param rawUrl - Target upstream URL.
 * @returns `true` if the host blocks browser CORS requests.
 */
export function requiresBrowserProxy(rawUrl: string): boolean {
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

/**
 * Injects server-side GitHub/GitLab API authorization headers from `process.env` when running
 * outside the browser and targeting `api.github.com` or `gitlab.com`.
 *
 * @param url - Target request URL.
 * @param baseHeaders - Existing request headers.
 * @returns Headers object with server auth tokens merged when applicable.
 */
export function buildServerAuthHeaders(
  url: string,
  baseHeaders: Record<string, string>
): Record<string, string> {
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

/**
 * Executes an HTTP GET request with timeout and exponential-backoff retries on 429/503 or network errors.
 *
 * @param url - Target URL to fetch.
 * @param headers - Request headers.
 * @param timeoutMs - Per-attempt timeout in milliseconds.
 * @returns Fetch {@link Response}, or `null` if all attempts failed.
 */
export async function fetchSingleAttempt(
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

/**
 * Fetches a URL directly on the server, or in the browser using `/api/proxy`, public CORS relays,
 * or direct fetch with fallback and API telemetry recording.
 *
 * @param url - Upstream URL to fetch.
 * @param acceptHeader - `Accept` header value.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns Fetch {@link Response}, or `null` if unreachable.
 */
export async function fetchWithFallback(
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
        'User-Agent': 'Omniver/1.0 (+https://github.com/sgkens/pkgpulse)',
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

/**
 * Fetches JSON from `url` via {@link fetchWithFallback} and returns structured diagnostics on failure.
 *
 * @param url - Target JSON endpoint.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns {@link FetchDiagnosticResult} containing `data`, `status`, and optional `error`.
 */
export async function fetchJsonDiagnostic<T>(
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

/**
 * Fetches and parses JSON from `url`, returning `null` on any network, HTTP, or parse failure.
 *
 * @param url - Target JSON endpoint.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns Parsed JSON payload, or `null`.
 */
export async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const res = await fetchJsonDiagnostic<T>(url, timeoutMs);
  return res.data;
}

/**
 * Sends a JSON `POST` request with direct-first and `/api/proxy` fallback in browser environments.
 *
 * @param url - Target endpoint URL.
 * @param payload - JSON-serializable request body.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns Parsed JSON response, or `null` on failure.
 */
export async function postJsonWithFallback<T>(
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
          'User-Agent': 'Omniver/1.0 (+https://github.com/sgkens/pkgpulse)',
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
