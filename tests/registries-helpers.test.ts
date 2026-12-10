import { describe, expect, it } from 'bun:test';
import {
  addDaysIso,
  cleanRepoUrl,
  extractJsDelivrLatestVersion,
  fromJsrNpmCompat,
  inferRepoFromHomepage,
  mapOsvSeverity,
  normalizeJsScopeInput,
  osvEcosystemForPkg,
  parseJsDelivrTarget,
  pickLatestComposerVersion,
  sleepAbortable,
  toJsrNpmCompat,
} from '../src/lib/registries/helpers.ts';
import { buildServerAuthHeaders, requiresBrowserProxy } from '../src/lib/registries/http.ts';
import {
  decodeXmlEntities,
  normalizeODataJsonRecord,
  parseODataXmlWithRegex,
  sanitizeODataXmlFeed,
} from '../src/lib/registries/odata.ts';

describe('registries/helpers', () => {
  it('cleans repo URLs and infers GitHub/GitLab repos from homepage URLs', () => {
    expect(cleanRepoUrl('git+https://github.com/sgkens/pkgpulse.git')).toBe(
      'https://github.com/sgkens/pkgpulse'
    );
    expect(cleanRepoUrl({ url: 'https://gitlab.com/org/repo.git' })).toBe(
      'https://gitlab.com/org/repo'
    );
    expect(cleanRepoUrl(undefined)).toBeUndefined();

    expect(inferRepoFromHomepage('https://github.com/sgkens/pkgpulse/tree/main')).toBe(
      'https://github.com/sgkens/pkgpulse'
    );
    expect(inferRepoFromHomepage('https://example.com/docs')).toBeUndefined();
    expect(inferRepoFromHomepage('not a url')).toBeUndefined();
  });

  it('handles jsDelivr targets, versions, and JSR compat slugs', () => {
    expect(parseJsDelivrTarget('gh/owner/repo')).toEqual({ type: 'gh', target: 'owner/repo' });
    expect(parseJsDelivrTarget('npm/lodash')).toEqual({ type: 'npm', target: 'lodash' });
    expect(parseJsDelivrTarget('svelte')).toEqual({ type: 'npm', target: 'svelte' });

    expect(extractJsDelivrLatestVersion({ tags: { latest: '5.0.0' } })).toBe('5.0.0');
    expect(extractJsDelivrLatestVersion({ versions: [{ version: '1.2.3' }] })).toBe('1.2.3');
    expect(extractJsDelivrLatestVersion(null)).toBeUndefined();

    expect(normalizeJsScopeInput('std/path')).toBe('@std/path');
    expect(normalizeJsScopeInput('@std/path')).toBe('@std/path');
    expect(toJsrNpmCompat('@std/path')).toBe('@jsr/std__path');
    expect(fromJsrNpmCompat('@jsr/std__path')).toBe('@std/path');
    expect(fromJsrNpmCompat('lodash')).toBeNull();
  });

  it('maps OSV ecosystems/severities, picks Composer versions, and handles date/sleep helpers', async () => {
    expect(osvEcosystemForPkg('javascript')).toBe('npm');
    expect(osvEcosystemForPkg('python')).toBe('PyPI');
    expect(osvEcosystemForPkg('dotnet')).toBe('NuGet');
    expect(osvEcosystemForPkg('chocolatey')).toBeNull();

    expect(mapOsvSeverity({ database_specific: { severity: 'CRITICAL' } })).toBe('CRITICAL');
    expect(mapOsvSeverity({ database_specific: { severity: 'MEDIUM' } })).toBe('MODERATE');
    expect(mapOsvSeverity({})).toBe('UNKNOWN');

    const picked = pickLatestComposerVersion({
      'dev-main': { version: 'dev-main', time: '2026-02-01T00:00:00Z' },
      'v1.4.0': {
        version: 'v1.4.0',
        time: '2026-01-15T00:00:00Z',
        homepage: 'https://example.com',
        license: ['MIT'],
        source: { url: 'https://github.com/acme/pkg.git' },
      },
    });
    expect(picked.version).toBe('1.4.0');
    expect(picked.license).toBe('MIT');
    expect(picked.repository).toBe('https://github.com/acme/pkg');

    expect(addDaysIso('2026-01-10', -5)).toBe('2026-01-05');
    expect(addDaysIso('invalid', 1)).toBe('invalid');

    const ctrl = new AbortController();
    ctrl.abort();
    expect(await sleepAbortable(50, ctrl.signal)).toBe(false);
    expect(await sleepAbortable(5)).toBe(true);
  });
});

describe('registries/http', () => {
  it('detects CORS-blocked hosts and injects server auth headers', () => {
    expect(requiresBrowserProxy('https://community.chocolatey.org/api/v2/Packages()')).toBe(true);
    expect(requiresBrowserProxy('https://rubygems.org/api/v1/downloads/all.json')).toBe(true);
    expect(requiresBrowserProxy('https://rubygems.org/api/v1/gems/rails.json')).toBe(false);
    expect(requiresBrowserProxy('https://registry.npmjs.org/svelte')).toBe(false);

    const prevGh = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_test123';
    try {
      const headers = buildServerAuthHeaders('https://api.github.com/repos/a/b', { Accept: 'application/json' });
      expect(headers.Authorization).toBe('Bearer ghp_test123');
    } finally {
      if (prevGh === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevGh;
    }
  });
});

describe('registries/odata', () => {
  it('sanitizes truncated XML feeds, decodes entities, and parses XML/JSON OData entries', () => {
    const brokenXml =
      '<feed><entry><d:Id>git</d:Id><d:Version>2.45.0</d:Version><d:Summary>Git &amp; tools</d:Summary><d:DownloadCount>5000</d:DownloadCount></entry><link rel="next"><m:error>';
    const sanitized = sanitizeODataXmlFeed(brokenXml);
    expect(sanitized.endsWith('</feed>')).toBe(true);
    expect(decodeXmlEntities('A &lt; B &amp; &quot;C&quot;')).toBe('A < B & "C"');

    const parsedXml = parseODataXmlWithRegex(sanitized);
    expect(parsedXml.length).toBe(1);
    expect(parsedXml[0]?.id).toBe('git');
    expect(parsedXml[0]?.version).toBe('2.45.0');
    expect(parsedXml[0]?.description).toBe('Git & tools');
    expect(parsedXml[0]?.downloadCount).toBe(5000);

    const jsonEntry = normalizeODataJsonRecord({
      Id: 'pwsh',
      Version: '7.4.1',
      DownloadCount: 1200,
      PackageSize: 2048,
      ProjectSourceUrl: 'git+https://github.com/PowerShell/PowerShell.git',
      Published: '2026-01-01T00:00:00Z',
      IsLatestVersion: true,
    });
    expect(jsonEntry?.id).toBe('pwsh');
    expect(jsonEntry?.sizeKb).toBe(2);
    expect(jsonEntry?.published).toBe('2026-01-01');
    expect(normalizeODataJsonRecord({ Id: 'missing-ver' })).toBeNull();
  });
});
