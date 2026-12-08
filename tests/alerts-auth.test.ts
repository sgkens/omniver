import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluatePackageAlerts } from '../server/alerts.ts';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from '../server/auth.ts';
import type { PackageRecord } from '../src/lib/types.ts';

describe('alerts & auth cryptography', () => {
  it('evaluates CVE, deprecation, stale repo, and volume swing alerts', () => {
    const oldPush = new Date(Date.now() - 250 * 86400_000).toISOString();
    const dailySeries = [
      ...Array.from({ length: 30 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        npm: 1000,
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        date: `2026-02-${String((i % 28) + 1).padStart(2, '0')}`,
        npm: 200,
      })),
    ];

    const pkg: PackageRecord = {
      id: 'pkg-alert-1',
      name: 'legacy-pkg',
      ecosystem: 'javascript',
      scope: 'unscoped',
      description: 'Test',
      channels: { npm: 'legacy-pkg' },
      latestVersion: '1.0.0',
      deprecated: 'Use modern-pkg instead',
      advisories: [{ id: 'GHSA-1234', summary: 'Prototype pollution', severity: 'HIGH' }],
      repoHealth: {
        provider: 'github',
        fullName: 'acme/legacy-pkg',
        stars: 10,
        forks: 1,
        openIssues: 2,
        pushedAt: oldPush,
      },
      dailySeries,
      releases: [],
      lastSyncedAt: '2026-02-01T00:00:00.000Z',
      syncSource: 'live',
    };

    const alerts = evaluatePackageAlerts([pkg], { alertThresholdPct: 30, staleDaysThreshold: 180 });
    const kinds = new Set(alerts.map((a) => a.kind));
    assert.ok(kinds.has('cve'));
    assert.ok(kinds.has('deprecated'));
    assert.ok(kinds.has('stale'));
    assert.ok(kinds.has('volume_swing'));
  });

  it('hashes/verifies passwords and signs/verifies session tokens', () => {
    const hash = hashPassword('super-secret-password');
    assert.ok(verifyPassword('super-secret-password', hash));
    assert.equal(verifyPassword('wrong-password', hash), false);

    const token = signSessionToken('alice', 'admin');
    const verified = verifySessionToken(token);
    assert.deepEqual(verified, { username: 'alice', role: 'admin' });
    assert.equal(verifySessionToken(`${token}tampered`), null);
  });
});
