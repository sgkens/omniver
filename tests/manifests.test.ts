import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPackageRecordFromManifest, parseManifestContent } from '../src/lib/manifests.ts';

describe('manifests parser & repo pinned usage', () => {
  it('parses package.json dependencies with pinned versions', () => {
    const raw = JSON.stringify({
      name: '@acme/web-app',
      dependencies: {
        svelte: '^5.60.2',
        zod: '3.24.0',
      },
      devDependencies: {
        typescript: '^7.0.2',
      },
    });
    const prodOnly = parseManifestContent('package.json', raw, false);
    assert.ok(prodOnly);
    assert.equal(prodOnly.ecosystem, 'javascript');
    assert.equal(prodOnly.projectScope, '@acme');
    assert.equal(prodOnly.packages.length, 2);
    assert.deepEqual(prodOnly.packages[0], { name: 'svelte', dev: false, version: '^5.60.2' });

    const withDev = parseManifestContent('package.json', raw, true);
    assert.ok(withDev);
    assert.equal(withDev.packages.length, 3);
    assert.equal(withDev.packages[2].version, '^7.0.2');
  });

  it('parses composer.json and attaches usedIn repo metadata', () => {
    const raw = JSON.stringify({
      name: 'acme/api',
      require: {
        php: '^8.3',
        'laravel/framework': '^11.0',
      },
    });
    const parsed = parseManifestContent('composer.json', raw, false);
    assert.ok(parsed);
    assert.equal(parsed.ecosystem, 'php');
    assert.equal(parsed.packages[0].name, 'laravel/framework');
    assert.equal(parsed.packages[0].version, '^11.0');

    const record = buildPackageRecordFromManifest('laravel/framework', 'php', 'acme', {
      repoName: 'acme/api',
      pinnedVersion: '^11.0',
      file: 'composer.json',
      dev: false,
    });
    assert.equal(record.usedIn?.length, 1);
    assert.equal(record.usedIn?.[0].pinnedVersion, '^11.0');
  });
});
