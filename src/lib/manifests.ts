import type { Ecosystem, PackageRecord, RepoUsageEntry } from './types.ts';
import { inferEcosystem, parseScope, primaryChannelForEcosystem, slugId } from './utils.ts';

/** Single dependency extracted from a package manifest file. */
export interface ParsedManifestPackage {
  name: string;
  dev: boolean;
  version?: string;
}

/** Result of parsing a project manifest (`package.json`, `Cargo.toml`, `pyproject.toml`, etc.). */
export interface ManifestParseResult {
  ecosystem: Ecosystem;
  detectedFormat: string;
  projectScope: string;
  projectName?: string;
  packages: ParsedManifestPackage[];
}

function cleanScope(raw: string, fallback: string): string {
  const s = raw.trim().replace(/^@/, '').replace(/[^a-zA-Z0-9._-]+/g, '-');
  return s ? `@${s}` : fallback;
}

function parseIniSections(text: string): Record<string, string[]> {
  const sections: Record<string, string[]> = {};
  let current = 'root';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      current = secMatch[1].trim().toLowerCase();
      if (!sections[current]) sections[current] = [];
      continue;
    }
    if (!sections[current]) sections[current] = [];
    sections[current].push(line);
  }
  return sections;
}

function extractTomlStringArray(lines: string[], keyName: string): string[] {
  const joined = lines.join('\n');
  const re = new RegExp(`${keyName}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm');
  const match = joined.match(re);
  if (!match?.[1]) return [];
  const items: string[] = [];
  const strRe = /["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = strRe.exec(match[1])) !== null) {
    items.push(m[1]);
  }
  return items;
}

function parsePep508Name(spec: string): string | null {
  const cleaned = spec.split(';')[0]?.trim() ?? '';
  if (!cleaned || cleaned.startsWith('-') || cleaned.startsWith('#')) return null;
  const match = cleaned.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
  return match?.[1] ?? null;
}

/**
 * Parses a package manifest file (`package.json`, `composer.json`, `Cargo.toml`, `pyproject.toml`,
 * `requirements.txt`, `Gemfile`, `mix.exs`, or `*.csproj`) into normalized dependency entries.
 *
 * @param filename - Original manifest filename (used for format detection).
 * @param rawContent - Raw text content of the manifest.
 * @param includeDev - Whether to include development/test dependencies.
 * @returns Parsed {@link ManifestParseResult}, or `null` if the format is unrecognized.
 */
export function parseManifestContent(
  filename: string,
  rawContent: string,
  includeDev = false
): ManifestParseResult | null {
  const nameLower = filename.trim().toLowerCase();
  const content = rawContent.trim();
  if (!content) return null;

  // 1. package.json / composer.json (JSON)
  if (nameLower.endsWith('.json') || content.startsWith('{')) {
    try {
      const json = JSON.parse(content) as Record<string, unknown>;
      const looksComposer =
        nameLower.includes('composer') ||
        Boolean(json.require && typeof json.require === 'object') ||
        Boolean(json['require-dev'] && typeof json['require-dev'] === 'object');

      if (looksComposer) {
        const req = (json.require as Record<string, unknown>) ?? {};
        const reqDev = (json['require-dev'] as Record<string, unknown>) ?? {};
        const pkgs: ParsedManifestPackage[] = [];
        const seen = new Set<string>();

        for (const [dep, val] of Object.entries(req)) {
          if (dep === 'php' || dep.startsWith('ext-') || dep.startsWith('lib-') || !dep.includes('/')) continue;
          if (!seen.has(dep.toLowerCase())) {
            seen.add(dep.toLowerCase());
            pkgs.push({ name: dep, dev: false, version: typeof val === 'string' ? val : undefined });
          }
        }
        if (includeDev) {
          for (const [dep, val] of Object.entries(reqDev)) {
            if (dep === 'php' || dep.startsWith('ext-') || dep.startsWith('lib-') || !dep.includes('/')) continue;
            if (!seen.has(dep.toLowerCase())) {
              seen.add(dep.toLowerCase());
              pkgs.push({ name: dep, dev: true, version: typeof val === 'string' ? val : undefined });
            }
          }
        }

        const rawName = typeof json.name === 'string' ? json.name : 'composer-app';
        const scope = rawName.includes('/') ? rawName.split('/')[0] : rawName;
        return {
          ecosystem: 'php',
          detectedFormat: 'composer.json',
          projectScope: scope || 'composer',
          projectName: typeof json.name === 'string' ? json.name.trim() : undefined,
          packages: pkgs,
        };
      }

      // Default: package.json
      const deps = (json.dependencies as Record<string, unknown>) ?? {};
      const devDeps = (json.devDependencies as Record<string, unknown>) ?? {};
      const peerDeps = (json.peerDependencies as Record<string, unknown>) ?? {};
      const pkgs: ParsedManifestPackage[] = [];
      const seen = new Set<string>();

      const pushJs = (k: string, dev: boolean, val?: unknown) => {
        const clean = k.trim();
        if (!clean || seen.has(clean.toLowerCase())) return;
        seen.add(clean.toLowerCase());
        pkgs.push({ name: clean, dev, version: typeof val === 'string' ? val : undefined });
      };

      for (const [k, v] of Object.entries(deps)) pushJs(k, false, v);
      for (const [k, v] of Object.entries(peerDeps)) pushJs(k, false, v);
      if (includeDev) {
        for (const [k, v] of Object.entries(devDeps)) pushJs(k, true, v);
      }

      const rawName = typeof json.name === 'string' ? json.name : 'app';
      const scope = rawName.startsWith('@') && rawName.includes('/')
        ? rawName.split('/')[0]
        : cleanScope(rawName, '@app');

      return {
        ecosystem: 'javascript',
        detectedFormat: 'package.json',
        projectScope: scope,
        projectName: typeof json.name === 'string' ? json.name.trim() : undefined,
        packages: pkgs,
      };
    } catch {
      // fall through
    }
  }

  // 2. *.csproj (XML)
  if (nameLower.endsWith('.csproj') || /<PackageReference\s+/i.test(content)) {
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();
    const refRe = /<PackageReference\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\/PackageReference\s*>)/gi;
    let m: RegExpExecArray | null;
    while ((m = refRe.exec(content)) !== null) {
      const id = m[1].match(/\bInclude\s*=\s*["']([^"']+)["']/i)?.[1].trim();
      if (id && !seen.has(id.toLowerCase())) {
        seen.add(id.toLowerCase());
        const version = m[1].match(/\bVersion\s*=\s*["']([^"']+)["']/i)?.[1] ?? m[2]?.match(/<Version>\s*([^<]+)\s*<\/Version>/i)?.[1].trim();
        pkgs.push({ name: id, dev: false, version });
      }
    }
    return {
      ecosystem: 'dotnet',
      detectedFormat: '.csproj',
      projectScope: 'nuget',
      projectName: filename.trim().replace(/.*[\\/]|\.csproj$/gi, '') || undefined,
      packages: pkgs,
    };
  }

  // 3. Cargo.toml
  if (nameLower.includes('cargo.toml') || /^\[dependencies\]/m.test(content)) {
    const sections = parseIniSections(content);
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();

    const extractTomlDeps = (lines: string[] | undefined, dev: boolean) => {
      if (!lines) return;
      for (const line of lines) {
        const m = line.match(/^([A-Za-z0-9_-]+)\s*=/);
        if (!m?.[1]) continue;
        const name = m[1].trim();
        if (!seen.has(name.toLowerCase())) {
          seen.add(name.toLowerCase());
          const spec = line.slice(line.indexOf('=') + 1).trim();
          const version = spec.match(/^["']([^"']+)["']/)?.[1] ?? spec.match(/\bversion\s*=\s*["']([^"']+)["']/)?.[1];
          pkgs.push({ name, dev, version });
        }
      }
    };

    extractTomlDeps(sections['dependencies'], false);
    if (includeDev) {
      extractTomlDeps(sections['dev-dependencies'], true);
      extractTomlDeps(sections['build-dependencies'], true);
    }

    let pkgName = 'cargo';
    for (const line of sections['package'] ?? []) {
      const m = line.match(/^name\s*=\s*["']([^"']+)["']/);
      if (m?.[1]) {
        pkgName = m[1];
        break;
      }
    }

    return {
      ecosystem: 'rust',
      detectedFormat: 'Cargo.toml',
      projectScope: pkgName,
      projectName: pkgName === 'cargo' ? undefined : pkgName,
      packages: pkgs,
    };
  }

  // 4. pyproject.toml
  if (nameLower.includes('pyproject.toml') || /^\[(project|tool\.poetry)/m.test(content)) {
    const sections = parseIniSections(content);
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();

    const addPy = (raw: string, dev: boolean) => {
      const parsed = parsePep508Name(raw);
      if (!parsed || parsed.toLowerCase() === 'python' || seen.has(parsed.toLowerCase())) return;
      seen.add(parsed.toLowerCase());
      const version = raw.slice(parsed.length).trim();
      pkgs.push({ name: parsed, dev, version: version || undefined });
    };

    for (const dep of extractTomlStringArray(sections['project'] ?? [], 'dependencies')) {
      addPy(dep, false);
    }
    if (includeDev) {
      for (const [secName, secLines] of Object.entries(sections)) {
        if (secName.startsWith('project.optional-dependencies')) {
          for (const line of secLines) {
            const m = line.match(/([A-Za-z0-9._-]+)\s*=\s*\[/);
            if (m?.[1]) {
              for (const dep of extractTomlStringArray(secLines, m[1])) {
                addPy(dep, true);
              }
            }
          }
        }
      }
    }
    for (const line of sections['tool.poetry.dependencies'] ?? []) {
      const m = line.match(/^([A-Za-z0-9._-]+)\s*=/);
      if (m?.[1]) addPy(m[1], false);
    }
    if (includeDev) {
      for (const line of sections['tool.poetry.group.dev.dependencies'] ?? sections['tool.poetry.dev-dependencies'] ?? []) {
        const m = line.match(/^([A-Za-z0-9._-]+)\s*=/);
        if (m?.[1]) addPy(m[1], true);
      }
    }

    return {
      ecosystem: 'python',
      detectedFormat: 'pyproject.toml',
      projectScope: 'python',
      projectName: (sections['project'] ?? sections['tool.poetry'])?.find((line) => /^name\s*=/.test(line))?.match(/["']([^"']+)["']/)?.[1],
      packages: pkgs,
    };
  }

  // 5. Gemfile
  if (nameLower.includes('gemfile') || /^\s*gem\s+['"]/m.test(content)) {
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      const m = line.match(/^gem\s+["']([^"']+)["']/);
      if (m?.[1]) {
        const name = m[1].trim();
        if (!seen.has(name.toLowerCase())) {
          seen.add(name.toLowerCase());
          const version = line.slice(m[0].length).match(/^\s*,\s*["']([^"']+)["']/)?.[1];
          pkgs.push({ name, dev: false, version });
        }
      }
    }
    return {
      ecosystem: 'ruby',
      detectedFormat: 'Gemfile',
      projectScope: 'ruby',
      packages: pkgs,
    };
  }

  // 6. mix.exs (Elixir / Hex)
  if (nameLower === 'mix.exs' || content.includes('defp deps')) {
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();
    const depRe = /\{\s*:([a-z0-9_]+)\s*(?:,\s*"([^"]+)")?/g;
    let m: RegExpExecArray | null;
    while ((m = depRe.exec(content)) !== null) {
      const dep = m[1];
      if (!dep || seen.has(dep)) continue;
      seen.add(dep);
      pkgs.push({ name: dep, dev: false, version: m[2] || undefined });
    }
    if (pkgs.length > 0) {
      return {
        ecosystem: 'elixir',
        detectedFormat: 'mix.exs',
        projectScope: 'hex',
        projectName: content.match(/\bapp:\s*:([a-z0-9_]+)/)?.[1],
        packages: pkgs,
      };
    }
  }

  // 7. requirements.txt fallback
  if (nameLower.includes('requirements') || nameLower.endsWith('.txt') || /^[A-Za-z0-9._-]+\s*(?:==|>=|<=|~=|!=|>|<|$)/m.test(content)) {
    const pkgs: ParsedManifestPackage[] = [];
    const seen = new Set<string>();
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      const parsed = parsePep508Name(line);
      if (parsed && !seen.has(parsed.toLowerCase())) {
        seen.add(parsed.toLowerCase());
        const version = line.slice(parsed.length).trim();
        pkgs.push({ name: parsed, dev: false, version: version || undefined });
      }
    }
    if (pkgs.length > 0) {
      return {
        ecosystem: 'python',
        detectedFormat: 'requirements.txt',
        projectScope: 'python',
        packages: pkgs,
      };
    }
  }

  return null;
}

/**
 * Constructs a new {@link PackageRecord} skeleton from a parsed manifest dependency.
 *
 * @param name - Package identifier in its ecosystem registry.
 * @param ecosystem - Target {@link Ecosystem}.
 * @param scopeOverride - Optional project scope override (e.g. `@my-app`).
 * @param usage - Optional repository pinned-version usage entry.
 * @returns Initialized {@link PackageRecord} ready for live sync.
 */
export function buildPackageRecordFromManifest(
  name: string,
  ecosystem: Ecosystem,
  scopeOverride?: string,
  usage?: RepoUsageEntry
): PackageRecord {
  const primary = primaryChannelForEcosystem(ecosystem);
  const scope = scopeOverride?.trim() || parseScope(name, ecosystem);

  const record: PackageRecord = {
    id: `${slugId(name)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    ecosystem,
    scope,
    description: '',
    channels:
      ecosystem === 'javascript'
        ? {
            npm: name,
            jsdelivr: name,
            umd: name,
          }
        : { [primary]: name },
    latestVersion: '',
    dailySeries: [],
    releases: [],
    lastSyncedAt: null,
    syncSource: 'manual',
    ...(usage ? { usedIn: [usage] } : {}),
  };

  // Ensure inferEcosystem matches cleanly
  record.ecosystem = inferEcosystem(record);
  return record;
}
