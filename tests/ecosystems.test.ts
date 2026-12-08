import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseManifestContent } from '../src/lib/manifests.ts';
import type { PackageRecord } from '../src/lib/types.ts';
import {
  computePackageStats,
  ecosystemLabel,
  registryBadgeClass,
  registryColorClass,
  sanitizePackageRecord,
} from '../src/lib/utils.ts';

describe('Elixir, Linux, and GH/GL Packages support', () => {
  it('parses mix.exs Elixir dependencies', () => {
    const raw = `
defmodule MyApp.MixProject do
  defp deps do
    [
      {:phoenix, "~> 1.7.14"},
      {:ecto_sql, "~> 3.12"}
    ]
  end
end
`;
    const parsed = parseManifestContent('mix.exs', raw, false);
    assert.ok(parsed);
    assert.equal(parsed.ecosystem, 'elixir');
    assert.equal(parsed.packages.length, 2);
    assert.deepEqual(parsed.packages[0], { name: 'phoenix', dev: false, version: '~> 1.7.14' });
  });

  it('sanitizes multi-channel Linux & GitHub/GitLab Packages and computes stats', () => {
    const linuxPkg: PackageRecord = {
      id: 'firefox-linux',
      name: 'org.mozilla.firefox',
      ecosystem: 'linux',
      scope: 'linux',
      description: 'Firefox',
      channels: { flathub: 'org.mozilla.firefox', snap: 'firefox', apt: 'firefox' },
      latestVersion: '132.0',
      dailySeries: [
        { date: '2026-02-01', npm: 0, jsr: 0, jsdelivr: 0, umd: 0, flathub: 5000, snap: 1200 },
      ],
      releases: [],
      lastSyncedAt: null,
      syncSource: 'manual',
    };

    const cleanLinux = sanitizePackageRecord(linuxPkg);
    assert.equal(cleanLinux.channels.flathub, 'org.mozilla.firefox');
    assert.equal(cleanLinux.channels.snap, 'firefox');
    assert.equal(cleanLinux.channels.apt, 'firefox');

    const stats = computePackageStats(cleanLinux, 30);
    assert.equal(stats.total30d, 6200);
    assert.equal(stats.flathub30d, 5000);
    assert.equal(stats.snap30d, 1200);
    assert.equal(ecosystemLabel('elixir'), 'Elixir (Hex)');
    assert.equal(ecosystemLabel('packages'), 'GitHub / GitLab');
    assert.ok(registryColorClass('hex').includes('purple'));
    assert.ok(registryBadgeClass('flathub').includes('emerald'));

    const vscodePkg: PackageRecord = {
      id: 'prettier-vsc',
      name: 'esbenp.prettier-vscode',
      ecosystem: 'vscode',
      scope: 'vscode',
      description: 'Prettier',
      channels: { vscode: 'esbenp.prettier-vscode', openvsx: 'esbenp.prettier-vscode' },
      latestVersion: '11.0.0',
      dailySeries: [
        { date: '2026-02-01', npm: 0, jsr: 0, jsdelivr: 0, umd: 0, vscode: 800, openvsx: 200 },
      ],
      releases: [],
      lastSyncedAt: null,
      syncSource: 'manual',
    };
    const cleanVsc = sanitizePackageRecord(vscodePkg);
    assert.equal(cleanVsc.channels.vscode, 'esbenp.prettier-vscode');
    assert.equal(cleanVsc.channels.openvsx, 'esbenp.prettier-vscode');
    assert.equal(computePackageStats(cleanVsc, 30).total30d, 1000);
    assert.equal(ecosystemLabel('docker'), 'Docker Hub');
    assert.ok(registryBadgeClass('dockerhub').includes('sky'));
  });
});
