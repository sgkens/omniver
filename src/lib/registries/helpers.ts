import type { Ecosystem, SecurityAdvisory } from '../types';

/** Raw jsDelivr package metadata payload used for version resolution. */
export interface JsDelivrPackageMeta {
  tags?: { latest?: string };
  versions?: Array<string | { version?: string }>;
}

/** Raw OSV vulnerability entry returned by `api.osv.dev`. */
export interface OsvVulnRaw {
  id?: string;
  summary?: string;
  details?: string;
  database_specific?: { severity?: string };
  severity?: Array<{ type?: string; score?: string }>;
  affected?: Array<{
    ranges?: Array<{
      events?: Array<{ fixed?: string }>;
    }>;
  }>;
  references?: Array<{ url?: string }>;
}

/**
 * Normalizes a repository URL or `{ url }` object by stripping `git+` prefixes and `.git` suffixes.
 *
 * @param repo - Repository URL string or object containing a `url` field.
 * @returns Cleaned repository URL, or `undefined` if absent.
 */
export function cleanRepoUrl(repo?: { url?: string } | string): string | undefined {
  if (!repo) return undefined;
  const raw = typeof repo === 'string' ? repo : repo.url;
  if (!raw) return undefined;
  return raw.replace(/^git\+/, '').replace(/\.git$/, '');
}

/**
 * Infers a canonical GitHub or GitLab repository URL from a package homepage URL.
 *
 * @param url - Package homepage URL.
 * @returns Normalized `https://github.com/owner/repo` or `https://gitlab.com/owner/repo` URL, or `undefined`.
 */
export function inferRepoFromHomepage(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean);
    if ((host === 'github.com' || host === 'gitlab.com') && parts.length >= 2) {
      return `https://${host}/${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    }
  } catch {
    // ignore invalid URL
  }
  return undefined;
}

/**
 * Parses a jsDelivr target string (e.g. `gh/owner/repo` or `npm/pkg`) into its channel type and target slug.
 *
 * @param raw - Raw jsDelivr package or GitHub repo identifier.
 * @returns Object containing `type` (`'npm'` or `'gh'`) and normalized `target`.
 */
export function parseJsDelivrTarget(raw: string): { type: 'npm' | 'gh'; target: string } {
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (trimmed.startsWith('gh/')) {
    return { type: 'gh', target: trimmed.slice(3).replace(/^\/+/, '') };
  }
  if (trimmed.startsWith('npm/')) {
    return { type: 'npm', target: trimmed.slice(4).replace(/^\/+/, '') };
  }
  return { type: 'npm', target: trimmed };
}

/**
 * Extracts the latest version string from a jsDelivr package metadata response.
 *
 * @param meta - Parsed jsDelivr package metadata, or `null`.
 * @returns Latest version tag or first listed version, or `undefined` if unavailable.
 */
export function extractJsDelivrLatestVersion(meta: JsDelivrPackageMeta | null): string | undefined {
  if (!meta) return undefined;
  if (meta.tags?.latest) return meta.tags.latest;
  const first = meta.versions?.[0];
  if (!first) return undefined;
  return typeof first === 'string' ? first : first.version;
}

/**
 * Normalizes a JS scope/package input by ensuring `scope/pkg` inputs carry a leading `@`
 * unless already prefixed with `@`, `gh/`, or `npm/`.
 *
 * @param raw - User-supplied package or scope string.
 * @returns Normalized scope/package identifier.
 */
export function normalizeJsScopeInput(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (t.startsWith('@') || t.startsWith('gh/') || t.startsWith('npm/') || !t.includes('/')) {
    return t;
  }
  return `@${t}`;
}

/**
 * Converts an npm-compat JSR slug (`@jsr/scope__pkg`) back to a native JSR slug (`@scope/pkg`).
 *
 * @param slug - npm compatibility package name.
 * @returns Native `@scope/pkg` identifier, or `null` if not a JSR compat slug.
 */
export function fromJsrNpmCompat(slug: string): string | null {
  const t = slug.trim();
  if (!t.startsWith('@jsr/') || !t.includes('__')) return null;
  const rest = t.slice(5);
  const idx = rest.indexOf('__');
  if (idx <= 0) return null;
  return `@${rest.slice(0, idx)}/${rest.slice(idx + 2)}`;
}

/**
 * Converts a native JSR slug (`@scope/pkg`) into its npm-compatibility package name (`@jsr/scope__pkg`).
 *
 * @param jsrSlug - Native JSR package slug.
 * @returns npm compatibility slug, or `null` if invalid.
 */
export function toJsrNpmCompat(jsrSlug: string): string | null {
  const trimmed = normalizeJsScopeInput(jsrSlug);
  if (!trimmed.startsWith('@') || !trimmed.includes('/')) return null;
  const [scope, name] = trimmed.slice(1).split('/');
  if (!scope || !name) return null;
  return `@jsr/${scope}__${name}`;
}

/**
 * Maps a PkgPulse {@link Ecosystem} to the corresponding OSV.dev ecosystem identifier.
 *
 * @param eco - PkgPulse ecosystem key.
 * @returns OSV ecosystem string, or `null` if unsupported by OSV.
 */
export function osvEcosystemForPkg(eco: Ecosystem): string | null {
  switch (eco) {
    case 'javascript':
      return 'npm';
    case 'python':
      return 'PyPI';
    case 'ruby':
      return 'RubyGems';
    case 'rust':
      return 'crates.io';
    case 'php':
      return 'Packagist';
    case 'dotnet':
      return 'NuGet';
    default:
      return null;
  }
}

/**
 * Maps a raw OSV vulnerability object to a normalized {@link SecurityAdvisory} severity level.
 *
 * @param v - Raw OSV vulnerability payload.
 * @returns Normalized severity level.
 */
export function mapOsvSeverity(v: OsvVulnRaw): SecurityAdvisory['severity'] {
  const dbSev = v.database_specific?.severity?.toUpperCase();
  if (dbSev === 'CRITICAL' || dbSev === 'HIGH' || dbSev === 'MODERATE' || dbSev === 'LOW') {
    return dbSev;
  }
  if (dbSev === 'MEDIUM') return 'MODERATE';
  return 'UNKNOWN';
}

/**
 * Selects the latest non-dev Composer package version (falling back to dev versions if none)
 * and extracts release history entries, homepage, repository, and license metadata.
 *
 * @param versions - Packagist `versions` map keyed by version string.
 * @returns Selected latest version metadata and up to 8 recent release entries.
 */
export function pickLatestComposerVersion(
  versions?: Record<
    string,
    { version?: string; time?: string; homepage?: string; license?: string | string[]; source?: { url?: string } }
  >
): {
  version?: string;
  homepage?: string;
  repository?: string;
  license?: string;
  entries: Array<{ version: string; date: string }>;
} {
  if (!versions) return { entries: [] };
  const all = Object.values(versions)
    .filter((v) => v.version && v.time)
    .map((v) => ({
      version: v.version!.replace(/^v/, ''),
      rawVersion: v.version!,
      date: v.time!.slice(0, 10),
      time: v.time!,
      homepage: v.homepage,
      license: Array.isArray(v.license) ? v.license[0] : v.license,
      repository: cleanRepoUrl(v.source?.url),
      isDev: /dev/i.test(v.version!),
    }))
    .sort((a, b) => b.time.localeCompare(a.time));

  const stable = all.filter((v) => !v.isDev);
  const chosen = stable.length > 0 ? stable : all;
  const top = chosen[0];
  return {
    version: top?.version,
    homepage: top?.homepage,
    repository: top?.repository,
    license: top?.license,
    entries: chosen.slice(0, 8).map((v) => ({ version: v.version, date: v.date })),
  };
}

/**
 * Adds a signed number of UTC days to an ISO `YYYY-MM-DD` date string.
 *
 * @param isoDate - Base date in `YYYY-MM-DD` format.
 * @param deltaDays - Number of days to add (negative to subtract).
 * @returns Resulting `YYYY-MM-DD` date string.
 */
export function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

/**
 * Sleeps for `ms` milliseconds while respecting an optional {@link AbortSignal}.
 *
 * @param ms - Duration to sleep in milliseconds.
 * @param signal - Optional abort signal that cancels the sleep early.
 * @returns `true` if the full duration elapsed, or `false` if aborted.
 */
export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
