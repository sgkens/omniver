import { describe, expect, it } from 'bun:test';
import {
  classifyApiProvider,
  clearApiMetrics,
  loadApiMetrics,
  recordApiHit,
  subscribeApiMetrics,
} from '../src/lib/apiMetrics.ts';

describe('src/lib/apiMetrics', () => {
  it('classifies registry providers from upstream URLs', () => {
    expect(classifyApiProvider('https://registry.npmjs.org/svelte').provider).toBe('npm');
    expect(classifyApiProvider('https://data.jsdelivr.com/v1/stats/packages/npm/svelte').provider).toBe('jsDelivr');
    expect(classifyApiProvider('https://jsr.io/@std/path/meta.json').provider).toBe('JSR');
    expect(classifyApiProvider('https://pypi.org/pypi/fastapi/json').provider).toBe('PyPI');
    expect(classifyApiProvider('https://crates.io/api/v1/crates/serde').provider).toBe('Cargo');
    expect(classifyApiProvider('https://api.osv.dev/v1/query').provider).toBe('OSV.dev');
    expect(classifyApiProvider('https://api.github.com/repos/sgkens/pkgpulse').provider).toBe('GitHub');
    expect(classifyApiProvider('not-a-url').provider).toBe('Other');
  });

  it('records hits, notifies subscribers, and clears metrics in browser-like globals', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevLs = (globalThis as Record<string, unknown>).localStorage;

    (globalThis as Record<string, unknown>).window = globalThis;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    try {
      clearApiMetrics();
      const snapshots: number[] = [];
      const unsub = subscribeApiMetrics((b) => snapshots.push(b.totalHits));

      recordApiHit({
        url: 'https://registry.npmjs.org/vite',
        method: 'GET',
        transport: 'direct',
        status: 200,
        durationMs: 42.4,
      });
      recordApiHit({
        url: 'https://api.github.com/repos/vitejs/vite',
        method: 'GET',
        transport: 'local-proxy',
        status: 500,
        durationMs: 120,
      });

      const bundle = loadApiMetrics();
      expect(bundle.totalHits).toBe(2);
      expect(bundle.totalOk).toBe(1);
      expect(bundle.totalErrors).toBe(1);
      expect(bundle.providerStats.npm?.hits).toBe(1);
      expect(bundle.providerStats.GitHub?.errors).toBe(1);

      unsub();
      clearApiMetrics();
      expect(loadApiMetrics().totalHits).toBe(0);
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
      if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLs;
    }
  });
});
