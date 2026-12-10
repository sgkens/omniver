import { describe, expect, it } from 'bun:test';
import { computeMonthlyRollups } from '../src/lib/historyArchive.ts';
import { isDarkTheme, resolveEffectiveTheme } from '../src/lib/theme.ts';
import type { DailyMetricPoint, PackageRecord } from '../src/lib/types.ts';
import {
  buildMarkdownReport,
  buildMonthlyCsv,
  buildMonthlySeries,
  buildTimeSeriesCsv,
  changelogUrlForPackage,
  channelLabel,
  channelHasHistory,
  channelHistoryLabel,
  sanitizePackageRecord,
  computePackageHealth,
  computePackageStats,
  downsampleDailySeries,
  ecosystemLabel,
  ecosystemSupportsCdn,
  ecosystemTelemetryMode,
  formatCompact,
  formatMonthLabel,
  formatNumber,
  formatRelativeDate,
  formatSignedPct,
  mergeDailySeries,
  mergeDailySeriesFull,
  packageRegistryUrl,
  parseScope,
  registryBadgeClass,
  registryColorClass,
  renderSafeMarkdown,
  safeExternalUrl,
  splitHotAndColdSeries,
  trendColor,
} from '../src/lib/utils.ts';

function makeDaily(date: string, npm = 100, jsdelivr = 20): DailyMetricPoint {
  return {
    date,
    npm,
    jsr: 0,
    jsdelivr,
    umd: 0,
    rubygems: 0,
    pypi: 0,
    cargo: 0,
    composer: 0,
    nuget: 0,
    choco: 0,
    psgallery: 0,
  };
}

function makePkg(overrides: Partial<PackageRecord> = {}): PackageRecord {
  const days: DailyMetricPoint[] = [];
  for (let i = 0; i < 60; i++) {
    const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    // Higher downloads in the second 30 days to produce a positive trend
    days.push(makeDaily(dt, i >= 30 ? 200 : 100, 50));
  }
  return {
    id: 'pkg-utils-test',
    name: '@acme/logger',
    ecosystem: 'javascript',
    scope: '@acme',
    description: 'Structured logger',
    homepage: 'https://example.com',
    repository: 'https://github.com/acme/logger',
    license: 'MIT',
    channels: { npm: '@acme/logger', jsdelivr: '@acme/logger' },
    latestVersion: '1.2.3',
    dailySeries: days,
    lastSyncedAt: new Date().toISOString(),
    repoHealth: {
      stars: 1200,
      forks: 90,
      openIssues: 5,
      pushedAt: new Date().toISOString(),
      archived: false,
      license: 'MIT',
      provider: 'github',
    },
    releases: [{ id: 'r1', version: '1.2.3', date: new Date().toISOString().slice(0, 10), channel: 'npm' }],
    bundle: { gzipBytes: 4096, rawBytes: 12000 },
    ...overrides,
  };
}

describe('src/lib/utils helpers', () => {
  it('removes import placeholders and distinguishes unchecked, zero, and cached data', () => {
    const today = new Date().toISOString().slice(0, 10);
    const placeholder = makePkg({
      latestVersion: '0.1.0',
      lastSyncedAt: null,
      syncSource: 'manual',
      dailySeries: [makeDaily(today, 0, 0)],
      releases: [{
        id: 'placeholder',
        date: today,
        version: '0.1.0',
        channel: 'npm',
        notes: 'Imported from project manifest',
      }],
    });
    const fresh = sanitizePackageRecord(placeholder);
    expect(fresh.latestVersion).toBe('');
    expect(fresh.releases).toEqual([]);
    expect(fresh.dailySeries).toEqual([]);
    expect(computePackageHealth(fresh).pillars.at(-1)).toMatchObject({
      score: 0,
      detail: 'Advisories not checked',
    });

    const measured = {
      ...fresh,
      dailySeries: [makeDaily(today, 0, 0)],
      channelHistoryThrough: { npm: today },
      channelHistoryAt: { npm: new Date().toISOString() },
      syncErrors: { npm: 'Rate limited (429)' },
    };
    expect(channelHasHistory(measured, 'npm')).toBe(true);
    expect(channelHasHistory(measured, 'jsdelivr')).toBe(false);
    expect(channelHistoryLabel(measured, 'npm')).toBe('Cached history · Rate limited (429)');
  });

  it('formats numbers, compact units, percentages, trend colors, and dates', () => {
    expect(formatNumber(12345)).toBe('12,345');
    expect(formatCompact(950)).toBe('950');
    expect(formatCompact(1_500)).toBe('1.5k');
    expect(formatCompact(2_500_000)).toBe('2.50M');
    expect(formatCompact(3_000_000_000)).toBe('3.00B');
    expect(formatSignedPct(12.34)).toBe('+12.3%');
    expect(formatSignedPct(-4.56)).toBe('-4.6%');

    expect(trendColor(5, false)).toBeTruthy();
    expect(trendColor(-5, true)).toBe('#f87171');
    expect(trendColor(0, false)).toBeTruthy();

    expect(formatRelativeDate(null)).toBe('Never');
    expect(formatRelativeDate(new Date().toISOString())).toBe('Just now');
    expect(formatMonthLabel('2026-02')).toBe('Feb 2026');
  });

  it('validates external URLs and parses scopes across ecosystems', () => {
    expect(safeExternalUrl('https://github.com/sgkens/pkgpulse')).toBe(
      'https://github.com/sgkens/pkgpulse'
    );
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('not-a-url')).toBeUndefined();

    expect(parseScope('@sgkens/pkg', 'javascript')).toBe('@sgkens');
    expect(parseScope('vendor/package', 'php')).toBe('vendor');
    expect(parseScope('System.Text.Json', 'dotnet')).toBe('nuget');
    expect(parseScope('requests', 'python')).toBe('python');
  });

  it('provides ecosystem metadata, channel labels, and badge classes', () => {
    expect(ecosystemLabel('rust')).toContain('Cargo');
    expect(ecosystemSupportsCdn('javascript')).toBe(true);
    expect(ecosystemSupportsCdn('python')).toBe(false);
    expect(ecosystemTelemetryMode('javascript')).toBe('daily');
    expect(ecosystemTelemetryMode('dotnet')).toBe('cumulative');
    expect(channelLabel('npm')).toBe('npm');
    expect(channelLabel('psgallery')).toBe('PSGallery');
    expect(registryColorClass('npm')).toBeTruthy();
    expect(registryBadgeClass('pypi')).toBeTruthy();
  });

  it('merges, splits, downsamples, and rolls up daily series', () => {
    const base = [makeDaily('2026-01-01', 10, 5), makeDaily('2026-01-02', 20, 5)];
    const incoming = new Map<string, Partial<DailyMetricPoint>>([
      ['2026-01-02', { npm: 50, jsdelivr: 10 }],
      ['2026-01-03', { npm: 30, jsdelivr: 0 }],
    ]);
    const mergedFull = mergeDailySeriesFull(base, incoming);
    expect(mergedFull.length).toBe(3);
    expect(mergedFull[1]?.npm).toBe(50);

    const manyDays = Array.from({ length: 400 }, (_, i) => {
      const dt = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
      return makeDaily(dt, 10, 0);
    });
    const manyMap = new Map(manyDays.map((d) => [d.date, d]));
    const capped = mergeDailySeries([], manyMap);
    expect(capped.length).toBe(365);

    const { hotSeries, coldSeries } = splitHotAndColdSeries(manyDays, 365);
    expect(hotSeries.length).toBe(365);
    expect(coldSeries.length).toBe(35);

    const downsampled = downsampleDailySeries(manyDays, 40);
    expect(downsampled.length).toBeLessThanOrEqual(40);

    const monthly = buildMonthlySeries(manyDays);
    expect(monthly.length).toBeGreaterThan(10);
    expect(monthly[0]?.month).toMatch(/^\d{4}-\d{2}$/);

    const rollups = computeMonthlyRollups('pkg-1', manyDays);
    expect(rollups.length).toBeGreaterThan(10);
    expect(rollups[0]?.packageId).toBe('pkg-1');
  });

  it('computes package health scorecards and exports CSV/Markdown reports', () => {
    const pkg = makePkg();
    const stats = computePackageStats(pkg, 30);
    expect(stats.trendPct).toBeGreaterThan(0);

    const health = computePackageHealth(pkg, stats);
    expect(health.score).toBeGreaterThan(60);
    expect(['Healthy', 'Watch', 'Needs Attention']).toContain(health.status);

    const penalized = computePackageHealth(
      makePkg({
        deprecated: 'Use v2',
        advisories: [{ id: 'GHSA-1', severity: 'CRITICAL', summary: 'RCE', url: 'https://osv.dev' }],
        repoHealth: {
          stars: 10,
          forks: 1,
          openIssues: 1,
          pushedAt: '2020-01-01T00:00:00Z',
          archived: true,
          provider: 'github',
        },
      }),
      stats
    );
    expect(penalized.score).toBeLessThan(health.score);

    const csv = buildTimeSeriesCsv([pkg]);
    expect(csv).toContain('date,package,ecosystem,scope,total,npm');
    const monthlyCsv = buildMonthlyCsv([pkg]);
    expect(monthlyCsv).toContain('month,');
    const md = buildMarkdownReport([pkg]);
    expect(md).toContain('@acme/logger');

    const html = renderSafeMarkdown('# Release\n- **Added** `stats` [docs](https://example.com)\n<script>alert(1)</script>');
    expect(html).toContain('<h1');
    expect(html).toContain('<strong');
    expect(html).not.toContain('<script>');

    expect(packageRegistryUrl(pkg)?.url).toBe('https://www.npmjs.com/package/@acme/logger');
    expect(changelogUrlForPackage('https://github.com/acme/logger')).toBe('https://github.com/acme/logger/releases');
    expect(changelogUrlForPackage('https://gitlab.com/acme/logger')).toBe('https://gitlab.com/acme/logger/-/releases');

    expect(isDarkTheme('tokyo-night')).toBe(true);
    expect(isDarkTheme('dark-led')).toBe(true);
    expect(isDarkTheme('light')).toBe(false);
    expect(resolveEffectiveTheme('gruvbox-dark')).toBe('gruvbox-dark');
  });
});
