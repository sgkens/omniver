import { afterEach, describe, expect, it } from 'bun:test';
import {
  buildPackageRecordFromDiscovery,
  discoverPackages,
  lookupPackageMetadata,
  syncPackageLive,
  syncPackagesWithPool,
} from '../src/lib/registries.ts';
import {
  fetchJsonDiagnostic,
  fetchJsonWithTimeout,
  fetchWithFallback,
  postJsonWithFallback,
} from '../src/lib/registries/http.ts';
import { fetchODataEntries } from '../src/lib/registries/odata.ts';
import type { PackageRecord } from '../src/lib/types.ts';

const originalFetch = globalThis.fetch;

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockTextResponse(text: string, status = 200, contentType = 'text/xml'): Response {
  return new Response(text, {
    status,
    headers: { 'content-type': contentType },
  });
}

function makeBasePkg(overrides: Partial<PackageRecord> = {}): PackageRecord {
  return {
    id: 'test-pkg',
    name: 'svelte',
    ecosystem: 'javascript',
    scope: 'frontend',
    description: '',
    channels: { npm: 'svelte', jsdelivr: 'svelte' },
    latestVersion: '5.0.0',
    dailySeries: [],
    releases: [],
    lastSyncedAt: null,
    syncSource: 'manual',
    ...overrides,
  };
}

describe('registries/http & registries/odata with mocked fetch', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('fetches JSON diagnostics, timeouts, and POST payloads', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/rate-limited')) return mockJsonResponse({}, 429);
      if (url.includes('/server-err')) return mockJsonResponse({}, 502);
      if (url.includes('/bad-json')) return mockTextResponse('not-json', 200, 'application/json');
      if (url.includes('/odata-xml')) {
        return mockTextResponse(
          '<feed><entry><d:Id>git</d:Id><d:Version>2.45.0</d:Version><d:DownloadCount>999</d:DownloadCount></entry></feed>'
        );
      }
      if (url.includes('/odata-json')) {
        return mockJsonResponse({ d: { results: [{ Id: 'posh-git', Version: '1.1.0', DownloadCount: 500 }] } });
      }
      return mockJsonResponse({ ok: true, url });
    }) as typeof fetch;

    const okDiag = await fetchJsonDiagnostic<{ ok: boolean }>('https://example.test/ok', 1000);
    expect(okDiag.data?.ok).toBe(true);
    expect(okDiag.status).toBe(200);

    const err502 = await fetchJsonDiagnostic('https://example.test/server-err', 1000);
    expect(err502.data).toBeNull();
    expect(err502.error).toContain('502');

    const badJson = await fetchJsonDiagnostic('https://example.test/bad-json', 1000);
    expect(badJson.data).toBeNull();
    expect(badJson.error).toContain('Invalid JSON');

    const okVal = await fetchJsonWithTimeout<{ ok: boolean }>('https://example.test/ok', 1000);
    expect(okVal?.ok).toBe(true);

    const posted = await postJsonWithFallback<{ ok: boolean }>('https://api.osv.dev/v1/query', { q: 1 }, 1000);
    expect(posted?.ok).toBe(true);

    const direct = await fetchWithFallback('https://example.test/ok', 'application/json', 1000);
    expect(direct?.ok).toBe(true);

    const xmlEntries = await fetchODataEntries('https://example.test/odata-xml', 1000);
    expect(xmlEntries[0]?.id).toBe('git');

    const jsonEntries = await fetchODataEntries('https://example.test/odata-json', 1000);
    expect(jsonEntries[0]?.id).toBe('posh-git');
  });
});

describe('registries lookup, discovery, and live sync', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('looks up and discovers packages across ecosystems', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('registry.npmjs.org/-/v1/search')) {
        return mockJsonResponse({
          objects: [
            {
              package: {
                name: 'svelte',
                version: '5.60.2',
                description: 'Cybernetically enhanced web apps',
                links: { homepage: 'https://svelte.dev', repository: 'https://github.com/sveltejs/svelte' },
              },
            },
          ],
        });
      }
      if (url.includes('registry.npmjs.org/svelte/latest')) {
        return mockJsonResponse({
          version: '5.60.2',
          description: 'Cybernetically enhanced web apps',
          homepage: 'https://svelte.dev',
          repository: { url: 'git+https://github.com/sveltejs/svelte.git' },
        });
      }
      if (url.includes('data.jsdelivr.com/v1/package/npm/svelte')) {
        return mockJsonResponse({ tags: { latest: '5.60.2' } });
      }
      if (url.includes('pypi.org/pypi/fastapi/json')) {
        return mockJsonResponse({
          info: { name: 'fastapi', version: '0.115.0', summary: 'FastAPI', home_page: 'https://fastapi.tiangolo.com' },
        });
      }
      if (url.includes('crates.io/api/v1/crates?q=')) {
        return mockJsonResponse({
          crates: [{ name: 'serde', max_stable_version: '1.0.210', description: 'Serialization' }],
        });
      }
      if (url.includes('packagist.org/search.json')) {
        return mockJsonResponse({
          results: [{ name: 'laravel/framework', description: 'Laravel', url: 'https://laravel.com' }],
        });
      }
      return mockJsonResponse({}, 404);
    }) as typeof fetch;

    const lookup = await lookupPackageMetadata('svelte', 'javascript');
    expect(lookup.found).toBe(true);
    expect(lookup.hasNpm).toBe(true);
    expect(lookup.latestVersion).toBe('5.60.2');

    const pyLookup = await lookupPackageMetadata('fastapi', 'python');
    expect(pyLookup.found).toBe(true);
    expect(pyLookup.hasPypi).toBe(true);

    const jsDisc = await discoverPackages('svelte', 'javascript');
    expect(jsDisc.length).toBeGreaterThan(0);
    const built = buildPackageRecordFromDiscovery(jsDisc[0]!);
    expect(built.name).toBe('svelte');

    const rustDisc = await discoverPackages('serde', 'cargo');
    expect(rustDisc.some((d) => d.name === 'serde')).toBe(true);

    const phpDisc = await discoverPackages('laravel', 'composer');
    expect(phpDisc.some((d) => d.name === 'laravel/framework')).toBe(true);
  });

  it('keeps the last successful sync when feeds fail and checks real 0.1.0 releases', async () => {
    const today = new Date().toISOString().slice(0, 10);
    let failing = false;
    let queriedVersion: string | undefined;
    const retryable = (status: number) => new Response(null, {
      status,
      headers: { 'retry-after': '0.001' },
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (failing) return retryable(503);
      if (url.includes('api.npmjs.org/downloads/range/')) {
        return mockJsonResponse({ downloads: [{ day: today, downloads: 0 }] });
      }
      if (url.includes('registry.npmjs.org/svelte')) {
        return mockJsonResponse({ 'dist-tags': { latest: '0.1.0' }, time: { '0.1.0': `${today}T00:00:00Z` } });
      }
      if (url.includes('api.osv.dev/v1/query')) {
        queriedVersion = JSON.parse(String(init?.body)).version;
        return mockJsonResponse({});
      }
      return retryable(429);
    }) as typeof fetch;

    const synced = await syncPackageLive(makeBasePkg({ latestVersion: '' }));
    expect(queriedVersion).toBe('0.1.0');
    expect(synced.releases.map((release) => release.version)).toEqual(['0.1.0']);
    expect(synced.advisoryCheck?.version).toBe('0.1.0');
    expect(synced.channelHistoryThrough?.npm).toBe(today);
    expect(synced.syncErrors?.jsdelivr).toBe('Rate limited (429)');

    failing = true;
    const retry = await syncPackageLive(synced);
    expect(retry.lastSyncedAt).toBe(synced.lastSyncedAt);
    expect(retry.lastSyncAttemptAt).toBeTruthy();
    expect(retry.advisoryCheckFailed).toBe(true);
    expect(retry.channelHistoryThrough?.npm).toBe(today);
    expect(retry.syncErrors?.npm).toBe('Upstream HTTP 503');
  });

  it('syncs JavaScript, Python, Rust, PHP, and Ruby packages live', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.npmjs.org/downloads/range/')) {
        return mockJsonResponse({
          downloads: [
            { day: '2026-12-01', downloads: 500000 },
            { day: '2026-12-02', downloads: 520000 },
          ],
        });
      }
      if (url.includes('registry.npmjs.org/svelte')) {
        return mockJsonResponse({
          description: 'Svelte framework',
          homepage: 'https://svelte.dev',
          license: 'MIT',
          repository: { url: 'git+https://github.com/sveltejs/svelte.git' },
          'dist-tags': { latest: '5.60.2' },
          time: { '5.60.2': '2026-12-01T00:00:00Z' },
          versions: { '5.60.2': { dist: { unpackedSize: 20480 } } },
        });
      }
      if (url.includes('data.jsdelivr.com/v1/stats/packages/npm/svelte')) {
        return mockJsonResponse({ hits: { total: 10000, dates: { '2026-12-01': 1200 } } });
      }
      if (url.includes('api.osv.dev/v1/query')) {
        return mockJsonResponse({
          vulns: [{ id: 'GHSA-test', summary: 'Sample advisory', database_specific: { severity: 'LOW' } }],
        });
      }
      if (url.includes('api.github.com/repos/sveltejs/svelte')) {
        return mockJsonResponse({
          stargazers_count: 80000,
          forks_count: 4200,
          open_issues_count: 300,
          pushed_at: '2026-12-09T00:00:00Z',
          archived: false,
          license: { spdx_id: 'MIT' },
        });
      }
      if (url.includes('pypi.org/pypi/fastapi/json')) {
        return mockJsonResponse({
          info: { name: 'fastapi', version: '0.115.0', summary: 'FastAPI', license: 'MIT' },
          releases: { '0.115.0': [{ upload_time_iso_8601: '2026-12-01T00:00:00Z', size: 10240 }] },
        });
      }
      if (url.includes('pypistats.org/api/packages/fastapi/overall')) {
        return mockJsonResponse({ data: [{ category: 'without_mirrors', date: '2026-12-01', downloads: 90000 }] });
      }
      if (url.includes('crates.io/api/v1/crates/serde/downloads')) {
        return mockJsonResponse({ version_downloads: [{ date: '2026-12-01', downloads: 300000 }] });
      }
      if (url.includes('crates.io/api/v1/crates/serde')) {
        return mockJsonResponse({
          crate: { name: 'serde', max_stable_version: '1.0.210', downloads: 50000000, description: 'Serde' },
          versions: [{ num: '1.0.210', created_at: '2026-12-01T00:00:00Z', downloads: 1000000, crate_size: 81920 }],
        });
      }
      if (url.includes('repo.packagist.org/p2/laravel/framework.json')) {
        return mockJsonResponse({
          packages: {
            'laravel/framework': [
              { version: 'v11.30.0', time: '2026-12-01T00:00:00Z', license: ['MIT'] },
            ],
          },
        });
      }
      if (url.includes('packagist.org/packages/laravel/framework.json')) {
        return mockJsonResponse({
          package: {
            name: 'laravel/framework',
            description: 'Laravel',
            downloads: { total: 10000000, monthly: 500000, daily: 20000 },
            versions: { 'v11.30.0': { version: 'v11.30.0', time: '2026-12-01T00:00:00Z', license: ['MIT'] } },
          },
        });
      }
      if (url.includes('rubygems.org/api/v1/gems/rails.json')) {
        return mockJsonResponse({
          name: 'rails',
          version: '8.0.0',
          downloads: 90000000,
          info: 'Rails',
          licenses: ['MIT'],
        });
      }
      if (url.includes('bestgems.org/api/v1/gems/rails/daily_downloads.json')) {
        return mockJsonResponse([{ date: '2026-12-01', daily_downloads: 45000 }]);
      }
      return mockJsonResponse({}, 404);
    }) as typeof fetch;

    const syncedJs = await syncPackageLive(makeBasePkg());
    expect(syncedJs.latestVersion).toBe('5.60.2');
    expect(syncedJs.dailySeries.length).toBeGreaterThan(0);
    expect(syncedJs.advisories?.length).toBe(1);
    expect(syncedJs.repoHealth?.stars).toBe(80000);

    const syncedPy = await syncPackageLive(
      makeBasePkg({ id: 'py-1', name: 'fastapi', ecosystem: 'python', channels: { pypi: 'fastapi' } })
    );
    expect(syncedPy.latestVersion).toBe('0.115.0');

    const syncedRust = await syncPackageLive(
      makeBasePkg({ id: 'rs-1', name: 'serde', ecosystem: 'rust', channels: { cargo: 'serde' } })
    );
    expect(syncedRust.latestVersion).toBe('1.0.210');

    const syncedPhp = await syncPackageLive(
      makeBasePkg({
        id: 'php-1',
        name: 'laravel/framework',
        ecosystem: 'php',
        channels: { composer: 'laravel/framework' },
      })
    );
    expect(syncedPhp.latestVersion).toBe('11.30.0');

    const syncedRb = await syncPackageLive(
      makeBasePkg({ id: 'rb-1', name: 'rails', ecosystem: 'ruby', channels: { rubygems: 'rails' } })
    );
    expect(syncedRb.latestVersion).toBe('8.0.0');

    const poolResult = await syncPackagesWithPool([makeBasePkg()], 2);
    expect(poolResult.length).toBe(1);
  });
});
