import { cleanRepoUrl } from './helpers.ts';
import { fetchWithFallback } from './http.ts';

/** Normalized package entry parsed from an OData v2/v3 Atom XML or JSON feed. */
export interface ODataPackageEntry {
  id: string;
  version: string;
  description?: string;
  homepage?: string;
  repository?: string;
  downloadCount?: number;
  versionDownloadCount?: number;
  sizeKb?: number;
  published?: string;
  isLatest?: boolean;
}

function getXmlTagText(parent: Element, localName: string): string | undefined {
  const byNs = parent.getElementsByTagNameNS('*', localName);
  if (byNs.length > 0 && byNs[0]?.textContent) {
    return byNs[0].textContent.trim();
  }
  const byTag = parent.getElementsByTagName(`d:${localName}`);
  if (byTag.length > 0 && byTag[0]?.textContent) {
    return byTag[0].textContent.trim();
  }
  const plain = parent.getElementsByTagName(localName);
  if (plain.length > 0 && plain[0]?.textContent) {
    return plain[0].textContent.trim();
  }
  return undefined;
}

function getDirectAtomChildText(parent: Element, localName: string): string | undefined {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child && child.localName === localName && child.textContent?.trim()) {
      return child.textContent.trim();
    }
  }
  return undefined;
}

/**
 * Repairs truncated Chocolatey/NuGet OData v2 XML feeds by trimming trailing `<m:error>` fragments
 * after the final `</entry>` and closing `</feed>`.
 *
 * @param rawXml - Raw XML response body.
 * @returns Sanitized XML string safe for DOM or regex parsing.
 */
export function sanitizeODataXmlFeed(rawXml: string): string {
  const trimmed = rawXml.trim();
  if (!trimmed.startsWith('<')) return trimmed;
  // Chocolatey OData v2 Search() occasionally emits an unclosed `<link rel="next"><m:error>...`
  // footer after valid `<entry>` nodes; trim after the last complete `</entry>` and close `</feed>`.
  if (trimmed.includes('<entry>') || trimmed.includes('<entry ')) {
    const lastEntryEnd = trimmed.lastIndexOf('</entry>');
    if (lastEntryEnd >= 0 && !trimmed.includes('</feed>', lastEntryEnd)) {
      return `${trimmed.slice(0, lastEntryEnd + '</entry>'.length)}</feed>`;
    }
  }
  return trimmed;
}

/**
 * Decodes common XML character entities (`&lt;`, `&gt;`, `&quot;`, `&#39;`, `&amp;`).
 *
 * @param value - XML-encoded text.
 * @returns Decoded plain text string.
 */
export function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractRegexTag(block: string, tagPattern: string): string | undefined {
  const match = block.match(new RegExp(`<${tagPattern}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagPattern}>`, 'i'));
  if (!match?.[1]) return undefined;
  const cleaned = decodeXmlEntities(match[1].trim());
  return cleaned || undefined;
}

/**
 * Parses an OData Atom XML feed into {@link ODataPackageEntry} items using regex extraction
 * (used as a fallback when `DOMParser` is unavailable, such as in Node/Bun server runtimes).
 *
 * @param xml - OData Atom XML feed string.
 * @returns Array of parsed {@link ODataPackageEntry} objects.
 */
export function parseODataXmlWithRegex(xml: string): ODataPackageEntry[] {
  const out: ODataPackageEntry[] = [];
  const entryMatches = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? [];
  for (const block of entryMatches) {
    const atomId = extractRegexTag(block, 'id');
    const atomIdMatch = atomId?.match(/Id='([^']+)'/i);
    const id =
      extractRegexTag(block, 'd:Id') ||
      atomIdMatch?.[1] ||
      extractRegexTag(block, 'title');
    const version = extractRegexTag(block, 'd:Version') || extractRegexTag(block, 'Version');
    if (!id || !version) continue;

    const dlText = extractRegexTag(block, 'd:DownloadCount');
    const verDlText = extractRegexTag(block, 'd:VersionDownloadCount');
    const sizeText = extractRegexTag(block, 'd:PackageSize');
    const pubText = extractRegexTag(block, 'd:Published');
    const isLatestText = extractRegexTag(block, 'd:IsLatestVersion');
    const dlNum = dlText ? Number(dlText) : NaN;
    const verDlNum = verDlText ? Number(verDlText) : NaN;
    const sizeNum = sizeText ? Number(sizeText) : NaN;

    out.push({
      id,
      version,
      description:
        extractRegexTag(block, 'd:Summary') ||
        extractRegexTag(block, 'summary') ||
        extractRegexTag(block, 'd:Description'),
      homepage:
        extractRegexTag(block, 'd:ProjectUrl') || extractRegexTag(block, 'd:PackageProjectUrl'),
      repository: cleanRepoUrl(
        extractRegexTag(block, 'd:ProjectSourceUrl') || extractRegexTag(block, 'd:PackageSourceUrl')
      ),
      downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
      versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
      sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
      published: pubText ? pubText.slice(0, 10) : undefined,
      isLatest: isLatestText === 'true',
    });
  }
  return out;
}

/**
 * Normalizes a raw OData JSON record into an {@link ODataPackageEntry}.
 *
 * @param raw - Raw JSON object from an OData feed.
 * @returns Normalized {@link ODataPackageEntry}, or `null` if `id` or `version` is missing.
 */
export function normalizeODataJsonRecord(raw: Record<string, unknown>): ODataPackageEntry | null {
  const id = String(raw.Id ?? raw.id ?? '').trim();
  const version = String(raw.Version ?? raw.version ?? '').trim();
  if (!id || !version) return null;
  const dlRaw = raw.DownloadCount ?? raw.downloadCount;
  const verDlRaw = raw.VersionDownloadCount ?? raw.versionDownloadCount;
  const sizeRaw = raw.PackageSize ?? raw.packageSize;
  const dlNum = typeof dlRaw === 'number' ? dlRaw : Number(dlRaw);
  const verDlNum = typeof verDlRaw === 'number' ? verDlRaw : Number(verDlRaw);
  const sizeNum = typeof sizeRaw === 'number' ? sizeRaw : Number(sizeRaw);
  const rawRepo =
    typeof raw.ProjectSourceUrl === 'string' && raw.ProjectSourceUrl.trim()
      ? raw.ProjectSourceUrl.trim()
      : typeof raw.PackageSourceUrl === 'string' && raw.PackageSourceUrl.trim()
        ? raw.PackageSourceUrl.trim()
        : undefined;
  return {
    id,
    version,
    description:
      typeof raw.Summary === 'string' && raw.Summary.trim()
        ? raw.Summary.trim()
        : typeof raw.Description === 'string'
          ? raw.Description.trim()
          : undefined,
    homepage:
      typeof raw.ProjectUrl === 'string' && raw.ProjectUrl.trim()
        ? raw.ProjectUrl.trim()
        : typeof raw.PackageProjectUrl === 'string' && raw.PackageProjectUrl.trim()
          ? raw.PackageProjectUrl.trim()
          : undefined,
    repository: cleanRepoUrl(rawRepo),
    downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
    versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
    sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
    published: typeof raw.Published === 'string' ? raw.Published.slice(0, 10) : undefined,
    isLatest: Boolean(raw.IsLatestVersion),
  };
}

/**
 * Fetches and parses an OData feed (Chocolatey / PowerShell Gallery) supporting both JSON and Atom XML responses.
 *
 * @param url - OData endpoint URL.
 * @param timeoutMs - Request timeout in milliseconds.
 * @returns Array of parsed {@link ODataPackageEntry} records.
 */
export async function fetchODataEntries(url: string, timeoutMs = 8000): Promise<ODataPackageEntry[]> {
  try {
    const res = await fetchWithFallback(
      url,
      'application/atom+xml, application/xml, text/xml, */*',
      timeoutMs
    );
    if (!res?.ok) return [];
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as {
        d?: { results?: Array<Record<string, unknown>> } | Array<Record<string, unknown>> | Record<string, unknown>;
        value?: Array<Record<string, unknown>>;
      };
      let list: Array<Record<string, unknown>> = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (Array.isArray(parsed.value)) {
        list = parsed.value;
      } else if (Array.isArray(parsed.d)) {
        list = parsed.d;
      } else if (parsed.d && typeof parsed.d === 'object' && 'results' in parsed.d && Array.isArray(parsed.d.results)) {
        list = parsed.d.results;
      } else if (parsed.d && typeof parsed.d === 'object') {
        list = [parsed.d as Record<string, unknown>];
      }
      return list
        .map(normalizeODataJsonRecord)
        .filter((item): item is ODataPackageEntry => item !== null);
    }

    if (trimmed.startsWith('<')) {
      const sanitized = sanitizeODataXmlFeed(trimmed);
      if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(sanitized, 'text/xml');
        const entries = Array.from(doc.getElementsByTagName('entry'));
        if (entries.length > 0) {
          const out: ODataPackageEntry[] = [];
          for (const entry of entries) {
            const atomId = getDirectAtomChildText(entry, 'id');
            const atomIdMatch = atomId?.match(/Id='([^']+)'/i);
            const id =
              getXmlTagText(entry, 'Id') ||
              atomIdMatch?.[1] ||
              getDirectAtomChildText(entry, 'title');
            const version = getXmlTagText(entry, 'Version');
            if (!id || !version) continue;
            const dlText = getXmlTagText(entry, 'DownloadCount');
            const verDlText = getXmlTagText(entry, 'VersionDownloadCount');
            const sizeText = getXmlTagText(entry, 'PackageSize');
            const pubText = getXmlTagText(entry, 'Published');
            const isLatestText = getXmlTagText(entry, 'IsLatestVersion');
            const dlNum = dlText ? Number(dlText) : NaN;
            const verDlNum = verDlText ? Number(verDlText) : NaN;
            const sizeNum = sizeText ? Number(sizeText) : NaN;
            out.push({
              id,
              version,
              description:
                getXmlTagText(entry, 'Summary') ||
                getDirectAtomChildText(entry, 'summary') ||
                getXmlTagText(entry, 'Description'),
              homepage: getXmlTagText(entry, 'ProjectUrl') || getXmlTagText(entry, 'PackageProjectUrl'),
              repository: cleanRepoUrl(
                getXmlTagText(entry, 'ProjectSourceUrl') || getXmlTagText(entry, 'PackageSourceUrl')
              ),
              downloadCount: Number.isFinite(dlNum) && dlNum > 0 ? dlNum : undefined,
              versionDownloadCount: Number.isFinite(verDlNum) && verDlNum > 0 ? verDlNum : undefined,
              sizeKb: Number.isFinite(sizeNum) && sizeNum > 0 ? Math.max(1, Math.round(sizeNum / 1024)) : undefined,
              published: pubText ? pubText.slice(0, 10) : undefined,
              isLatest: isLatestText === 'true',
            });
          }
          if (out.length > 0) return out;
        }
      }
      return parseODataXmlWithRegex(sanitized);
    }

    return [];
  } catch {
    return [];
  }
}
