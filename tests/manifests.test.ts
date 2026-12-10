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
    assert.equal(prodOnly.projectName, '@acme/web-app');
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
    assert.equal(record.latestVersion, '');
    assert.deepEqual(record.dailySeries, []);
    assert.deepEqual(record.releases, []);
    assert.equal(record.usedIn?.length, 1);
    assert.equal(record.usedIn?.[0].pinnedVersion, '^11.0');
  });

  it('parses Cargo.toml, pyproject.toml, requirements.txt, Gemfile, and .csproj', () => {
    const cargo = parseManifestContent(
      'Cargo.toml',
      `[package]\nname = "my-crate"\n[dependencies]\nserde = "1.0"\ntokio = { version = "1.40" }\n[dev-dependencies]\ncriterion = "0.5"`,
      true
    );
    assert.equal(cargo?.ecosystem, 'rust');
    assert.equal(cargo?.packages.length, 3);
    assert.equal(cargo?.packages[0]?.version, '1.0');

    const pyproject = parseManifestContent(
      'pyproject.toml',
      `[project]\nname = "my-py"\ndependencies = ["fastapi>=0.110", "pydantic>=2.0"]`,
      false
    );
    assert.equal(pyproject?.ecosystem, 'python');
    assert.equal(pyproject?.packages.length, 2);
    assert.equal(pyproject?.packages[0]?.version, '>=0.110');

    const reqs = parseManifestContent(
      'requirements.txt',
      `# comment\nrequests==2.32.0\nuvicorn[standard]>=0.30\n-r base.txt`,
      false
    );
    assert.equal(reqs?.ecosystem, 'python');
    assert.equal(reqs?.packages.map((p) => p.name).join(','), 'requests,uvicorn');
    assert.equal(reqs?.packages[0]?.version, '==2.32.0');

    const gemfile = parseManifestContent(
      'Gemfile',
      `source "https://rubygems.org"\ngem "rails", "~> 7.1"\ngem "puma"\ngroup :development do\n  gem "rubocop"\nend`,
      true
    );
    assert.equal(gemfile?.ecosystem, 'ruby');
    assert.equal(gemfile?.packages.length, 3);

    const csproj = parseManifestContent(
      'App.csproj',
      `<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>`,
      false
    );
    assert.equal(csproj?.ecosystem, 'dotnet');
    assert.equal(csproj?.packages[0]?.name, 'Newtonsoft.Json');
  });
});
