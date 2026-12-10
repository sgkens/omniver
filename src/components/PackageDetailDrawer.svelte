<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import {
    AlertTriangle,
    BookOpen,
    Database,
    Download,
    ExternalLink,
    FileText,
    GitBranch,
    GitCompareArrows,
    GitFork,
    History,
    Layers,
    Maximize2,
    Minimize2,
    Package,
    Pencil,
    Pin,
    Plus,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
    Star,
    Trash2,
    X,
  } from 'lucide-svelte';
  import {
    getPackageArchiveMeta,
    loadMergedPackageDailySeries,
    loadMergedPackageMonthlySource,
    upsertPackageArchive,
  } from '../lib/historyArchive';
  import { backfillNpmHistory, type NpmBackfillProgress } from '../lib/registries';
  import type {
    DailyMetricPoint,
    Ecosystem,
    HistoryArchiveMeta,
    PackageRecord,
    RegistryChannel,
    ReleaseEntry,
  } from '../lib/types';
  import {
    buildTimeSeriesCsv,
    downloadFile,
    changelogUrlForPackage,
    channelLabel,
    computePackageHealth,
    channelHasHistory,
    channelHistoryLabel,
    packageHasVolume,
    computePackageStats,
    ecosystemLabel,
    ecosystemTelemetryMode,
    formatCompact,
    formatNumber,
    formatRelativeDate,
    formatSignedPct,
    inferEcosystem,
    packageRegistryUrl,
    parseScope,
    primaryChannelForEcosystem,
    renderSafeMarkdown,
    safeExternalUrl,
    sanitizePackageRecord,
    trendColor,
  } from '../lib/utils';
  import MonthlyChart from './MonthlyChart.svelte';
  import TrendChart from './TrendChart.svelte';

  interface Props {
    pkg: PackageRecord;
    syncing?: boolean;
    isOnline?: boolean;
    startEditing?: boolean;
    dark?: boolean;
    onClose: () => void;
    onCopyLink: () => void;
    onSync: (pkg: PackageRecord) => void;
    onTogglePin?: (pkg: PackageRecord) => void;
    onCompare?: (pkg: PackageRecord) => void;
    onUpdatePackage: (updated: PackageRecord) => void;
    onArchiveUpdated?: (updated: PackageRecord) => void;
    onDeletePackage: (id: string) => void;
  }

  let {
    pkg,
    syncing = false,
    isOnline = true,
    startEditing = false,
    dark = false,
    onClose,
    onCopyLink,
    onSync,
    onTogglePin,
    onCompare,
    onUpdatePackage,
    onArchiveUpdated,
    onDeletePackage,
  }: Props = $props();

  let expanded = $state(false);

  const ecosystem = $derived(inferEcosystem(pkg));
  const primaryChannel = $derived(primaryChannelForEcosystem(ecosystem));
  const stats = $derived(computePackageStats(pkg, 30));
  const health = $derived(computePackageHealth(pkg));
  const versionBreakdownTotal = $derived(
    (pkg.versionBreakdown ?? []).reduce((acc, item) => acc + item.hits, 0)
  );
  const safeHomepage = $derived(safeExternalUrl(pkg.homepage));
  const safeRepository = $derived(safeExternalUrl(pkg.repository));
  const registryLink = $derived(packageRegistryUrl(pkg));
  const changelogLink = $derived(changelogUrlForPackage(safeRepository));
  const repoHostLabel = $derived(
    safeRepository?.includes('gitlab.com')
      ? 'GitLab'
      : safeRepository?.includes('github.com')
        ? 'GitHub'
        : 'Repo'
  );

  let confirmDelete = $state(false);
  let activeForm = $state<'none' | 'edit' | 'release' | 'snapshot'>('none');
  let chartCadence = $state<'daily' | 'monthly'>('daily');
  let expandedReleaseId = $state<string | null>(null);

  let archiveMeta = $state<HistoryArchiveMeta | null>(null);
  let backfilling = $state(false);
  let backfillProgress = $state<NpmBackfillProgress | null>(null);
  let backfillNotice = $state<string | null>(null);
  let exportingCsv = $state(false);
  let lastMetaPkgId = '';
  let backfillController: AbortController | null = null;

  // Edit package form state
  let editEcosystem = $state<Ecosystem>('javascript');
  let editName = $state('');
  let editScope = $state('');
  let editDescription = $state('');
  let editVersion = $state('');
  let editHomepage = $state('');
  let editRepository = $state('');
  let editUseNpm = $state(false);
  let editNpmSlug = $state('');
  let editUseJsr = $state(false);
  let editJsrSlug = $state('');
  let editUseJsdelivr = $state(false);
  let editJsdelivrSlug = $state('');
  let editUseUmd = $state(false);
  let editUmdSlug = $state('');
  let editSingleSlug = $state('');

  // Release form state
  let relVersion = $state('');
  let relChannel = $state<RegistryChannel>('npm');
  let relDate = $state(new Date().toISOString().slice(0, 10));
  let relSizeKb = $state('');
  let relNotes = $state('');

  // Manual hit snapshot form state
  let snapDate = $state(new Date().toISOString().slice(0, 10));
  let snapNpm = $state('0');
  let snapJsr = $state('0');
  let snapJsd = $state('0');
  let snapUmd = $state('0');
  let snapSingle = $state('0');

  function populateEditForm(source: PackageRecord) {
    const eco = inferEcosystem(source);
    const prim = primaryChannelForEcosystem(eco);
    editEcosystem = eco;
    editName = source.name;
    editScope = source.scope;
    editDescription = source.description ?? '';
    editVersion = source.latestVersion ?? '';
    editHomepage = source.homepage ?? '';
    editRepository = source.repository ?? '';
    editUseNpm = Boolean(source.channels.npm);
    editNpmSlug = source.channels.npm ?? source.name;
    editUseJsr = Boolean(source.channels.jsr);
    editJsrSlug = source.channels.jsr ?? '';
    editUseJsdelivr = Boolean(source.channels.jsdelivr);
    editJsdelivrSlug = source.channels.jsdelivr ?? source.name;
    editUseUmd = Boolean(source.channels.umd);
    editUmdSlug = source.channels.umd ?? source.name;
    editSingleSlug = source.channels[prim] ?? source.name;
    relChannel = prim;
  }

  $effect(() => {
    populateEditForm(pkg);
    confirmDelete = false;
    activeForm = startEditing ? 'edit' : 'none';
  });

  $effect(() => {
    const id = pkg.id;
    const syncedAt = pkg.lastSyncedAt;
    const seriesLen = pkg.dailySeries.length;
    void syncedAt;
    void seriesLen;

    if (id !== lastMetaPkgId) {
      if (backfillController) {
        backfillController.abort();
        backfillController = null;
      }
      lastMetaPkgId = id;
      backfilling = false;
      backfillProgress = null;
      backfillNotice = null;
    }

    let cancelled = false;
    getPackageArchiveMeta(id)
      .then((meta) => {
        if (!cancelled) archiveMeta = meta;
      })
      .catch(() => {
        if (!cancelled) archiveMeta = null;
      });

    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    return () => {
      if (backfillController) {
        backfillController.abort();
        backfillController = null;
      }
    };
  });

  async function startNpmBackfill() {
    if (backfilling || !isOnline) return;
    backfillController = new AbortController();
    backfilling = true;
    backfillProgress = null;
    backfillNotice = null;

    try {
      const res = await backfillNpmHistory(pkg, {
        signal: backfillController.signal,
        onProgress: (p) => {
          backfillProgress = p;
        },
      });
      if (res.meta) archiveMeta = res.meta;
      onArchiveUpdated?.(res.updatedPkg);

      if (res.stoppedReason === 'up-to-date') {
        backfillNotice = `Archive already reaches ${res.meta?.npmCreatedAt ?? res.meta?.earliestDate ?? '2015-01-10'}.`;
      } else if (res.stoppedReason === 'aborted') {
        backfillNotice = `Cancelled — preserved ${formatNumber(res.daysAdded)} downloaded days in cold archive.`;
      } else if (res.stoppedReason === 'rate-limited') {
        backfillNotice = `Paused by npm rate limit — saved ${formatNumber(res.daysAdded)} historical days so far.`;
      } else {
        backfillNotice = `Backfilled ${formatNumber(res.daysAdded)} days back to ${res.meta?.earliestDate ?? 'origin'}.`;
      }
    } catch {
      backfillNotice = 'Backfill interrupted — saved completed chunks to IndexedDB.';
    } finally {
      backfilling = false;
      backfillController = null;
    }
  }

  function cancelNpmBackfill() {
    backfillController?.abort();
  }

  async function exportPackageFullCsv() {
    if (exportingCsv) return;
    exportingCsv = true;
    try {
      const fullRows = await loadMergedPackageDailySeries(pkg, 'all');
      const csv = buildTimeSeriesCsv([pkg], new Map([[pkg.id, fullRows]]));
      downloadFile(`${pkg.name.replace(/[^a-z0-9._-]/gi, '-')}-full-history.csv`, csv, 'text/csv;charset=utf-8');
    } finally {
      exportingCsv = false;
    }
  }

  function openEditForm() {
    if (activeForm === 'edit') {
      activeForm = 'none';
      return;
    }
    populateEditForm(pkg);
    activeForm = 'edit';
  }

  function syncJsrFromEditScope() {
    const cleanName = editName.trim();
    const bare = cleanName.startsWith('@') && cleanName.includes('/')
      ? cleanName.slice(cleanName.indexOf('/') + 1)
      : cleanName;
    const rawScope = editScope.trim();
    if (!bare || !rawScope || rawScope === 'unscoped') return;
    const prefix = rawScope.startsWith('@') ? rawScope : `@${rawScope}`;
    editJsrSlug = `${prefix}/${bare}`;
    editUseJsr = true;
  }

  function submitEdit(e: SubmitEvent, syncAfter = false) {
    e.preventDefault();
    const cleanName = editName.trim();
    if (!cleanName) return;

    const rawScope = editScope.trim();
    let normalizedScope = rawScope;
    if (!rawScope) {
      normalizedScope = parseScope(cleanName, editEcosystem);
    } else if (editEcosystem === 'javascript' && rawScope !== 'unscoped' && !rawScope.startsWith('@')) {
      normalizedScope = `@${rawScope}`;
    }

    const prim = primaryChannelForEcosystem(editEcosystem);
    const channels =
      editEcosystem === 'javascript'
        ? {
            npm: editUseNpm ? (editNpmSlug.trim() || cleanName) : undefined,
            jsr: editUseJsr ? (editJsrSlug.trim() || undefined) : undefined,
            jsdelivr: editUseJsdelivr ? (editJsdelivrSlug.trim() || cleanName) : undefined,
            umd: editUseUmd ? (editUmdSlug.trim() || cleanName) : undefined,
          }
        : { [prim]: editSingleSlug.trim() || cleanName };

    const updated: PackageRecord = sanitizePackageRecord({
      ...pkg,
      ecosystem: editEcosystem,
      name: cleanName,
      scope: normalizedScope,
      description: editDescription.trim(),
      latestVersion: editVersion.trim() || pkg.latestVersion,
      homepage: editHomepage.trim() || undefined,
      repository: editRepository.trim() || undefined,
      channels,
    });

    onUpdatePackage(updated);
    activeForm = 'none';
    if (syncAfter) {
      onSync(updated);
    }
  }

  function submitRelease(e: SubmitEvent) {
    e.preventDefault();
    const version = relVersion.trim();
    if (!version) return;

    const entry: ReleaseEntry = {
      id: `${pkg.id}-${relChannel}-${version}-${Date.now()}`,
      version,
      channel: relChannel,
      date: relDate || new Date().toISOString().slice(0, 10),
      sizeKb: relSizeKb ? Number(relSizeKb) : undefined,
      notes: relNotes.trim() || undefined,
      tag: 'latest',
    };

    const nextReleases = [entry, ...pkg.releases]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 50);

    onUpdatePackage({
      ...pkg,
      latestVersion: version,
      unpackedSizeKb: entry.sizeKb ?? pkg.unpackedSizeKb,
      releases: nextReleases,
      lastSyncedAt: new Date().toISOString(),
      syncSource: 'manual',
    });

    relVersion = '';
    relSizeKb = '';
    relNotes = '';
    activeForm = 'none';
  }

  async function submitSnapshot(e: SubmitEvent) {
    e.preventDefault();
    const date = snapDate || new Date().toISOString().slice(0, 10);
    const singleVal = Math.max(0, Number(snapSingle) || 0);

    const patch: Partial<DailyMetricPoint> =
      ecosystem === 'javascript'
        ? {
            npm: Math.max(0, Number(snapNpm) || 0),
            jsr: Math.max(0, Number(snapJsr) || 0),
            jsdelivr: Math.max(0, Number(snapJsd) || 0),
            umd: Math.max(0, Number(snapUmd) || 0),
          }
        : {
            [primaryChannel]: singleVal,
          };

    const { hotSeries, meta } = await upsertPackageArchive(
      pkg.id,
      new Map([[date, patch]]),
      pkg.dailySeries
    );
    archiveMeta = meta;

    const channelHistoryThrough = { ...pkg.channelHistoryThrough };
    for (const channel of Object.keys(pkg.channels) as RegistryChannel[]) {
      if (patch[channel] !== undefined && date > (channelHistoryThrough[channel] ?? '')) {
        channelHistoryThrough[channel] = date;
      }
    }
    onUpdatePackage({
      ...pkg,
      dailySeries: hotSeries,
      channelHistoryThrough,
      lastSyncedAt: new Date().toISOString(),
      syncSource: 'manual',
    });

    activeForm = 'none';
  }

  function exportPackageSnapshot() {
    const snapshot = { schemaVersion: 1, exportedAt: new Date().toISOString(), packages: [pkg] };
    const name = pkg.name.replace(/[^a-z0-9._-]/gi, '-');
    downloadFile(`${name}-snapshot.json`, JSON.stringify(snapshot, null, 2), 'application/json');
  }

  function single30dVolume(): number {
    switch (ecosystem) {
      case 'ruby':
        return stats.rubygems30d;
      case 'python':
        return stats.pypi30d;
      case 'rust':
        return stats.cargo30d;
      case 'php':
        return stats.composer30d;
      case 'dotnet':
        return stats.nuget30d;
      case 'chocolatey':
        return stats.choco30d;
      case 'powershell':
        return stats.psgallery30d;
      case 'elixir':
        return stats.hex30d ?? 0;
      case 'linux':
        return (stats.flathub30d ?? 0) + (stats.aur30d ?? 0) + (stats.snap30d ?? 0) + (stats.apt30d ?? 0) + (stats.rpm30d ?? 0);
      case 'packages':
        return (stats.github30d ?? 0) + (stats.gitlab30d ?? 0);
      case 'docker':
        return stats.dockerhub30d ?? 0;
      case 'vscode':
        return (stats.vscode30d ?? 0) + (stats.openvsx30d ?? 0);
      default:
        return stats.total30d;
    }
  }
</script>

<div
  transition:fade={{ duration: 150 }}
  class="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
  role="dialog"
  aria-modal="true"
  aria-label={pkg.name}
>
  {#if !expanded}
    <button type="button" class="flex-1 cursor-default" aria-label="Close detail panel" onclick={onClose}></button>
  {/if}

  <aside
    transition:fly={{ x: 24, duration: 210, easing: cubicOut }}
    class="flex h-full w-full flex-col bg-white transition-all duration-200 dark:bg-slate-900 {expanded
      ? 'max-w-none'
      : 'max-w-2xl border-l border-slate-200 dark:border-slate-800'}"
  >
    <!-- Header -->
    <div class="border-b border-slate-200 px-4 py-4 sm:px-6 dark:border-slate-800">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 class="font-mono text-lg font-semibold text-slate-900 dark:text-slate-100">{pkg.name}</h2>
          <span class="inline-flex items-center rounded-md border border-[var(--accent-500)]/30 bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-text)] tabular-nums">
            {pkg.latestVersion ? `v${pkg.latestVersion}` : 'Unknown'}
          </span>
          <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
            {ecosystemLabel(ecosystem)} · {pkg.scope}
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          {#if onTogglePin}
            <button
              type="button"
              onclick={() => onTogglePin?.(pkg)}
              title={pkg.pinned ? 'Unpin package' : 'Pin package to top'}
              aria-label={pkg.pinned ? 'Unpin package' : 'Pin package to top'}
              class="inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer {pkg.pinned
                ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}"
            >
              <Pin class="h-3.5 w-3.5" />
            </button>
          {/if}
          {#if onCompare}
            <button
              type="button"
              onclick={() => onCompare?.(pkg)}
              title="Compare with other {ecosystemLabel(ecosystem)} packages"
              class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <GitCompareArrows class="h-3.5 w-3.5" />
              <span class="hidden sm:inline">Compare</span>
            </button>
          {/if}
          <button
            type="button"
            onclick={openEditForm}
            class="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer {activeForm === 'edit'
              ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'}"
          >
          <Pencil class="h-3.5 w-3.5" />
          Edit
        </button>
        <button
          type="button"
          onclick={() => onSync(pkg)}
          disabled={syncing || !isOnline}
          class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw class="h-3.5 w-3.5 {syncing ? 'animate-spin' : ''}" />
          {syncing ? 'Syncing…' : Object.keys(pkg.syncErrors ?? {}).length ? 'Retry Sync' : 'Sync Live'}
        </button>
        <button
          type="button"
          onclick={() => (expanded = !expanded)}
          title={expanded ? 'Revert panel width' : 'Expand full page'}
          aria-label={expanded ? 'Revert panel width' : 'Expand full page'}
          class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
        >
          {#if expanded}
            <Minimize2 class="h-4 w-4" />
          {:else}
            <Maximize2 class="h-4 w-4" />
          {/if}
        </button>
        <button
          type="button"
          onclick={onClose}
          aria-label="Close panel"
          class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      </div>

      <p class="mt-2 w-full text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        {pkg.description || 'No description provided.'}
      </p>
      <div class="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
        <span class="font-mono">{syncing ? 'Fetching registry data…' : pkg.lastSyncedAt
          ? `Last data received ${formatRelativeDate(pkg.lastSyncedAt)} · ${pkg.syncSource}`
          : pkg.lastSyncAttemptAt ? 'Sync finished without registry data' : 'Awaiting first sync'}</span>
        {#if pkg.unpackedSizeKb}
          <span>·</span>
          <span class="font-mono tabular-nums">{pkg.unpackedSizeKb} KB</span>
        {/if}
        {#if safeHomepage}
          <span>·</span>
          <a
            href={safeHomepage}
            target="_blank"
            rel="noreferrer"
            class="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
          >
            <BookOpen class="h-3 w-3" /> Docs <ExternalLink class="h-2.5 w-2.5" />
          </a>
        {/if}
        {#if safeRepository}
          <span>·</span>
          <a
            href={safeRepository}
            target="_blank"
            rel="noreferrer"
            class="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
          >
            <GitBranch class="h-3 w-3" /> {repoHostLabel} <ExternalLink class="h-2.5 w-2.5" />
          </a>
        {/if}
        {#if changelogLink}
          <span>·</span>
          <a
            href={changelogLink}
            target="_blank"
            rel="noreferrer"
            class="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
          >
            <FileText class="h-3 w-3" /> Changelog <ExternalLink class="h-2.5 w-2.5" />
          </a>
        {/if}
        {#if registryLink}
          <span>·</span>
          <a
            href={registryLink.url}
            target="_blank"
            rel="noreferrer"
            class="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
          >
            <Package class="h-3 w-3" /> {registryLink.label} <ExternalLink class="h-2.5 w-2.5" />
          </a>
        {/if}
      </div>
    </div>

    <!-- Scrollable Body -->
    <div class="smooth-scroll flex-1 space-y-6 overflow-y-auto px-6 py-5">
      {#if activeForm === 'edit'}
        <form onsubmit={(e) => submitEdit(e, false)} class="space-y-4 rounded-md border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">Edit Tracked Package</span>
            <button
              type="button"
              onclick={() => (activeForm = 'none')}
              class="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
            >
              Close editor
            </button>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Package Ecosystem
              <select
                bind:value={editEcosystem}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="javascript">JS Library</option>
                <option value="ruby">RubyGems</option>
                <option value="python">Python (PyPI)</option>
                <option value="rust">Cargo (Rust)</option>
                <option value="php">Composer (PHP)</option>
                <option value="dotnet">NuGet (.NET)</option>
                <option value="chocolatey">Chocolatey</option>
                <option value="powershell">PSGallery</option>
                <option value="elixir">Elixir (Hex)</option>
                <option value="linux">Linux Packages</option>
                <option value="packages">GitHub / GitLab Packages</option>
                <option value="docker">Docker Hub</option>
                <option value="vscode">VS Code / Open VSX</option>
              </select>
            </label>
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Package Name
              <input
                type="text"
                required
                bind:value={editName}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Scope / Group
              <input
                type="text"
                bind:value={editScope}
                placeholder="unscoped or @scope"
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label class="block text-[11px] font-medium text-slate-600 sm:col-span-2 dark:text-slate-400">
              Description
              <input
                type="text"
                bind:value={editDescription}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Latest Version
              <input
                type="text"
                bind:value={editVersion}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Homepage URL
              <input
                type="url"
                bind:value={editHomepage}
                placeholder="https://..."
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Repository URL
              <input
                type="url"
                bind:value={editRepository}
                placeholder="https://gitlab.com/..."
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          </div>

          {#if editEcosystem === 'javascript'}
            <div class="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-medium text-slate-700 dark:text-slate-300">Registry & CDN Channels</span>
                <button
                  type="button"
                  onclick={syncJsrFromEditScope}
                  class="text-[11px] text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Sync JSR from scope
                </button>
              </div>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" bind:checked={editUseNpm} class="rounded border-slate-300" />
                  <span class="w-16 shrink-0">npm</span>
                  <input
                    type="text"
                    disabled={!editUseNpm}
                    bind:value={editNpmSlug}
                    class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>

                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" bind:checked={editUseJsr} class="rounded border-slate-300" />
                  <span class="w-16 shrink-0">JSR</span>
                  <input
                    type="text"
                    disabled={!editUseJsr}
                    bind:value={editJsrSlug}
                    placeholder="@jsr-scope/pkg"
                    class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>

                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" bind:checked={editUseJsdelivr} class="rounded border-slate-300" />
                  <span class="w-16 shrink-0">jsDelivr</span>
                  <input
                    type="text"
                    disabled={!editUseJsdelivr}
                    bind:value={editJsdelivrSlug}
                    class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>

                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" bind:checked={editUseUmd} class="rounded border-slate-300" />
                  <span class="w-16 shrink-0">UMD/unpkg</span>
                  <input
                    type="text"
                    disabled={!editUseUmd}
                    bind:value={editUmdSlug}
                    class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
              </div>
            </div>
          {:else}
            <label class="block border-t border-slate-200 pt-3 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:text-slate-400">
              {channelLabel(primaryChannelForEcosystem(editEcosystem))} Package Identifier
              <input
                type="text"
                bind:value={editSingleSlug}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          {/if}

          <div class="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onclick={() => (activeForm = 'none')}
              class="rounded px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              class="rounded border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Save Changes
            </button>
            <button
              type="button"
              onclick={(e) => submitEdit(e as unknown as SubmitEvent, true)}
              class="rounded bg-[var(--accent-600)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer transition-colors"
            >
              Save & Sync Live
            </button>
          </div>
        </form>
      {/if}

      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <button type="button" onclick={onCopyLink} class="font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Copy package link</button>
        <button type="button" onclick={exportPackageSnapshot} class="font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Download package snapshot</button>
        <span class="text-slate-500 dark:text-slate-400">The link opens where this package is tracked. Share a snapshot to transfer its data.</span>
      </div>

      <!-- Channel Breakdown Strip -->
      {#if ecosystem === 'javascript'}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">npm (30d)</div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {channelHasHistory(pkg, 'npm') ? formatNumber(stats.npm30d) : '—'}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {channelHistoryLabel(pkg, 'npm')}
            </div>
          </div>

          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">JSR (30d)</div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {channelHasHistory(pkg, 'jsr') ? formatNumber(stats.jsr30d) : '—'}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {channelHistoryLabel(pkg, 'jsr')}
            </div>
          </div>

          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">jsDelivr Hits</div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {channelHasHistory(pkg, 'jsdelivr') ? formatNumber(stats.jsdelivr30d) : '—'}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {channelHistoryLabel(pkg, 'jsdelivr')}
            </div>
          </div>

          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">UMD / unpkg</div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {channelHasHistory(pkg, 'umd') ? formatNumber(stats.umd30d) : '—'}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {channelHistoryLabel(pkg, 'umd')}
            </div>
          </div>
        </div>
      {:else}
        {@const isCumulativeOnly = ecosystemTelemetryMode(ecosystem) === 'cumulative' && single30dVolume() === 0}
        {@const topVer = pkg.versionBreakdown?.[0]}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {isCumulativeOnly ? 'Top Version Hits' : `${channelLabel(primaryChannel)} (30d)`}
            </div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {#if isCumulativeOnly}
                {topVer ? formatCompact(topVer.hits) : 'Cumulative'}
              {:else}
                {channelHasHistory(pkg, primaryChannel) ? formatNumber(single30dVolume()) : '—'}
              {/if}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {#if isCumulativeOnly}
                {topVer ? `v${topVer.version} downloads` : 'Daily API unavailable'}
              {:else}
                {channelHistoryLabel(pkg, primaryChannel)}
              {/if}
            </div>
          </div>
          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {pkg.lifetimeDownloads ? 'Lifetime Downloads' : 'Distribution Size'}
            </div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100" title={pkg.lifetimeDownloads ? formatNumber(pkg.lifetimeDownloads) : undefined}>
              {#if pkg.lifetimeDownloads}
                {formatCompact(pkg.lifetimeDownloads)}
              {:else if pkg.unpackedSizeKb}
                {pkg.unpackedSizeKb} KB
              {:else}
                —
              {/if}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {pkg.lifetimeDownloads ? 'All versions' : 'Package archive'}
            </div>
          </div>
          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">Latest Version</div>
            <div class="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {pkg.latestVersion ? `v${pkg.latestVersion}` : 'Unknown'}
            </div>
            <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {pkg.releases.length} releases logged
            </div>
          </div>
          <div class="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            {#if isCumulativeOnly}
              <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">Registry Feed</div>
              <div class="mt-1 truncate font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                {pkg.syncStatus?.[primaryChannel] || 'Cumulative'}
              </div>
              <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                {ecosystem === 'dotnet' ? 'NuGet v3 + OSV' : 'OData v2 totals'}
              </div>
            {:else}
              <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">30d Trend</div>
              <div
                class="mt-1 font-mono text-base font-semibold tabular-nums"
                style="color: {trendColor(stats.trendPct, dark)}"
              >
                {packageHasVolume(pkg) ? formatSignedPct(stats.trendPct) : '—'}
              </div>
              <div class="mt-0.5 truncate font-mono text-[10px] text-slate-400">vs prior 30d</div>
            {/if}
          </div>
        </div>
      {/if}

      <!-- Alerts: Deprecation & OSV Security Advisories -->
      {#if pkg.deprecated}
        <div class="flex items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div class="font-semibold">Package Marked Deprecated</div>
            <p class="mt-0.5 text-[11px] opacity-90">{pkg.deprecated}</p>
          </div>
        </div>
      {/if}

      {#if (pkg.usedIn?.length ?? 0) > 0}
        <div class="rounded-md border border-slate-200 bg-slate-50/80 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/40">
          <div class="font-semibold text-slate-800 dark:text-slate-100">
            Project Dependencies ({pkg.usedIn?.length})
          </div>
          <p class="mt-1 text-slate-500 dark:text-slate-400">
            Registry version {pkg.latestVersion || 'unknown'} · OSV {pkg.advisoryCheck
              ? `checked v${pkg.advisoryCheck.version}`
              : 'not checked'}. Imported constraints describe what each project requests.
          </p>
          <div class="mt-2 space-y-1.5">
            {#each pkg.usedIn ?? [] as u (u.repoName + ':' + (u.file ?? ''))}
              <div class="flex items-center justify-between gap-2 rounded border border-slate-200/80 bg-white px-2.5 py-1.5 dark:border-slate-700/60 dark:bg-slate-900/70">
                <div class="min-w-0">
                  <span class="font-mono font-medium text-slate-900 dark:text-slate-100">{u.repoName}</span>
                  {#if u.file}
                    <span class="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">({u.file}{u.dev ? ', dev' : ''})</span>
                  {/if}
                </div>
                <span class="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {u.pinnedVersion || 'No version constraint'}
                </span>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      {#if pkg.syncErrors && Object.keys(pkg.syncErrors).length > 0}
        <div class="rounded-md border border-amber-200 bg-amber-50/80 p-3 text-xs dark:border-amber-900/60 dark:bg-amber-950/30">
          <div class="font-semibold text-amber-800 dark:text-amber-200">Channel Diagnostics</div>
          <div class="mt-1 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">
            {#each Object.entries(pkg.syncErrors) as [ch, msg]}
              <div><span class="font-mono font-semibold">{ch}:</span> {msg}</div>
            {/each}
          </div>
        </div>
      {/if}

      {#if (pkg.advisories?.length ?? 0) > 0}
        <div class="rounded-md border border-rose-200 bg-rose-50/80 p-3.5 text-xs dark:border-rose-900/70 dark:bg-rose-950/40">
          <div class="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-200">
            <ShieldAlert class="h-4 w-4 text-rose-600 dark:text-rose-400" />
            <span>{pkg.advisories?.length} Security {pkg.advisories?.length === 1 ? 'Advisory' : 'Advisories'}{pkg.advisoryCheck ? ` for v${pkg.advisoryCheck.version}` : ' from saved data'}</span>
          </div>
          <div class="mt-2 space-y-1.5">
            {#each pkg.advisories ?? [] as adv (adv.id)}
              {@const advUrl = safeExternalUrl(adv.url)}
              <div class="flex items-start justify-between gap-3 rounded border border-rose-200/70 bg-white/80 px-2.5 py-2 dark:border-rose-900/50 dark:bg-slate-900/70">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    {#if advUrl}
                      <a href={advUrl} target="_blank" rel="noreferrer" class="font-mono font-semibold text-rose-700 hover:underline dark:text-rose-300">
                        {adv.id}
                      </a>
                    {:else}
                      <span class="font-mono font-semibold text-rose-700 dark:text-rose-300">{adv.id}</span>
                    {/if}
                    {#if adv.severity}
                      <span class="font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-400">{adv.severity}</span>
                    {/if}
                    {#if adv.fixedIn}
                      <span class="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">Fixed in {adv.fixedIn}</span>
                    {/if}
                  </div>
                  <p class="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">{adv.summary}</p>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Per-package Chart (Daily vs Month-on-Month) -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-slate-600 dark:text-slate-400">Telemetry View</span>
          <div class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onclick={() => (chartCadence = 'daily')}
              class="rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer {chartCadence === 'daily'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              Daily
            </button>
            <button
              type="button"
              onclick={() => (chartCadence = 'monthly')}
              class="rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer {chartCadence === 'monthly'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              Month-on-Month
            </button>
          </div>
        </div>

        {#if chartCadence === 'daily'}
          <TrendChart
            series={pkg.dailySeries}
            {ecosystem}
            title="Package Daily Trend"
            subtitle={ecosystem === 'javascript'
              ? 'Recent daily history · older history loads on demand'
              : 'Recent daily history · older history loads on demand'}
            height={220}
            {dark}
            onLoadArchiveSeries={(win) => loadMergedPackageDailySeries(pkg, win)}
          />
        {:else}
          <MonthlyChart
            series={pkg.dailySeries}
            {ecosystem}
            title="Package Month-on-Month"
            subtitle="Calendar month rollups & month-over-month delta"
            height={220}
            {dark}
            onLoadArchiveMonthly={(span) => loadMergedPackageMonthlySource(pkg, span)}
          />
        {/if}

        <!-- Archive Depth & Multi-Year Backfill Strip -->
        <section class="rounded-md border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Database class="h-3.5 w-3.5 text-[var(--accent-text)]" />
                <span>Archive & History Depth</span>
              </div>
              <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                <span>
                  Span: {archiveMeta?.earliestDate ?? pkg.dailySeries[0]?.date ?? '—'} → {archiveMeta?.latestDate ?? pkg.dailySeries[pkg.dailySeries.length - 1]?.date ?? '—'}
                </span>
                <span>·</span>
                <span>{pkg.dailySeries.length}d hot</span>
                <span>·</span>
                <span>{archiveMeta?.coldDays ?? 0}d cold ({archiveMeta?.archivedMonths ?? 0} mo)</span>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onclick={exportPackageFullCsv}
                disabled={exportingCsv}
                class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download class="h-3.5 w-3.5" />
                {exportingCsv ? 'Exporting...' : 'Full History CSV'}
              </button>

              {#if ecosystem === 'javascript' && pkg.channels.npm}
                {#if backfilling}
                  <button
                    type="button"
                    onclick={cancelNpmBackfill}
                    class="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300 cursor-pointer"
                  >
                    <X class="h-3.5 w-3.5" />
                    Cancel Backfill
                  </button>
                {:else}
                  <button
                    type="button"
                    onclick={startNpmBackfill}
                    disabled={!isOnline}
                    title={isOnline ? 'Fetch all available npm daily downloads back to package creation' : 'Requires network connection'}
                    class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <History class="h-3.5 w-3.5" />
                    Backfill All-Time History
                  </button>
                {/if}
              {/if}
            </div>
          </div>

          {#if backfilling && backfillProgress}
            {@const pct = Math.min(100, Math.round((backfillProgress.fetchedChunks / Math.max(1, backfillProgress.estimatedTotalChunks)) * 100))}
            <div class="mt-3 space-y-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
              <div class="flex items-center justify-between font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                <span>Chunk {backfillProgress.fetchedChunks}/{backfillProgress.estimatedTotalChunks} · reached {backfillProgress.earliestReached}</span>
                <span>+{formatNumber(backfillProgress.daysAdded)}d</span>
              </div>
              <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  class="h-full rounded-full bg-[var(--accent-500)] transition-all duration-200"
                  style="width: {pct}%"
                ></div>
              </div>
            </div>
          {:else if backfilling}
            <div class="mt-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Checking npm package creation date and starting chunked archive backfill...
            </div>
          {:else if backfillNotice}
            <p class="mt-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">{backfillNotice}</p>
          {/if}
        </section>
      </div>

      <!-- Repo Health, Bundle Footprint & Health Scorecard -->
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section class="rounded-md border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck class="h-3.5 w-3.5 text-[var(--accent-text)]" />
              <span>Health Scorecard</span>
            </div>
            <div class="flex items-baseline gap-1.5 font-mono">
              <span
                class="text-sm font-bold tabular-nums {health.score >= 75
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : health.score >= 50
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'}"
              >
                {pkg.lastSyncedAt || pkg.releases.length ? `${health.score}/100` : 'Pending'}
              </span>
              <span class="text-[10px] text-slate-500 dark:text-slate-400">{pkg.lastSyncedAt || pkg.releases.length ? health.status : ''}</span>
            </div>
          </div>

          <div class="mt-3 space-y-2.5">
            {#each health.pillars as pillar (pillar.label)}
              <div>
                <div class="flex items-center justify-between text-[11px]">
                  <span class="font-medium text-slate-700 dark:text-slate-300">{pillar.label}</span>
                  <span class="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                    {pillar.score}/{pillar.max} · {pillar.detail}
                  </span>
                </div>
                <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    class="h-full rounded-full bg-[var(--accent-500)] transition-all duration-300"
                    style="width: {Math.round((pillar.score / pillar.max) * 100)}%"
                  ></div>
                </div>
              </div>
            {/each}
          </div>
        </section>

        <section class="rounded-md border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Package class="h-3.5 w-3.5 text-[var(--accent-text)]" />
              <span>Repository & Footprint</span>
            </div>
            {#if pkg.license || pkg.repoHealth?.license}
              <span class="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {pkg.license || pkg.repoHealth?.license}
              </span>
            {/if}
          </div>

          <div class="mt-3 grid grid-cols-2 gap-2.5 text-xs">
            <div class="rounded border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <div class="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                <Star class="h-3 w-3" /> Stars
              </div>
              <div class="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {pkg.repoHealth ? formatCompact(pkg.repoHealth.stars) : '—'}
              </div>
            </div>

            <div class="rounded border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <div class="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                <GitFork class="h-3 w-3" /> Forks / Issues
              </div>
              <div class="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {pkg.repoHealth ? `${formatCompact(pkg.repoHealth.forks)} / ${formatCompact(pkg.repoHealth.openIssues)}` : '—'}
              </div>
            </div>

            <div class="rounded border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <div class="text-[10px] text-slate-500 dark:text-slate-400">Bundle (Min / Gzip)</div>
              <div class="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {#if pkg.bundleMetrics}
                  {pkg.bundleMetrics.minKb} / {pkg.bundleMetrics.gzipKb} KB
                {:else if pkg.unpackedSizeKb}
                  {pkg.unpackedSizeKb} KB unpacked
                {:else}
                  —
                {/if}
              </div>
            </div>

            <div class="rounded border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
              <div class="text-[10px] text-slate-500 dark:text-slate-400">
                {pkg.bundleMetrics ? 'Dependencies' : 'Last Repo Activity'}
              </div>
              <div class="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {#if pkg.bundleMetrics}
                  {pkg.bundleMetrics.dependencyCount} {pkg.bundleMetrics.hasModule ? '· ESM' : ''}
                {:else if pkg.repoHealth?.pushedAt}
                  {pkg.repoHealth.pushedAt}
                {:else}
                  —
                {/if}
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Per-Version Adoption Breakdown -->
      {#if (pkg.versionBreakdown?.length ?? 0) > 0 && versionBreakdownTotal > 0}
        <section class="rounded-md border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Layers class="h-3.5 w-3.5 text-[var(--accent-text)]" />
              <span>Version Adoption Share</span>
            </div>
            <span class="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {formatCompact(versionBreakdownTotal)} across top {pkg.versionBreakdown?.length} releases
            </span>
          </div>
          <div class="mt-3 space-y-2">
            {#each pkg.versionBreakdown ?? [] as vb (vb.version)}
              {@const pct = Math.max(1, Math.round((vb.hits / versionBreakdownTotal) * 100))}
              <div class="grid grid-cols-12 items-center gap-2 text-[11px]">
                <span class="col-span-3 truncate font-mono font-medium text-slate-800 dark:text-slate-200">
                  v{vb.version}
                </span>
                <div class="col-span-6 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    class="h-full rounded-full bg-[var(--accent-500)]"
                    style="width: {pct}%"
                  ></div>
                </div>
                <span class="col-span-3 text-right font-mono text-slate-500 tabular-nums dark:text-slate-400">
                  {pct}% · {formatCompact(vb.hits)}
                </span>
              </div>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Quick Offline Entry Actions -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
        <span class="text-xs font-medium text-slate-700 dark:text-slate-300">Offline & Manual Entries</span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick={() => (activeForm = activeForm === 'release' ? 'none' : 'release')}
            class="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus class="h-3.5 w-3.5" /> Log Release
          </button>
          <button
            type="button"
            onclick={() => (activeForm = activeForm === 'snapshot' ? 'none' : 'snapshot')}
            class="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus class="h-3.5 w-3.5" /> Log Daily Hits
          </button>
        </div>
      </div>

      {#if activeForm === 'release'}
        <form onsubmit={submitRelease} class="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">Record New Release</div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label class="block text-[11px] text-slate-600 dark:text-slate-400">
              Version
              <input
                type="text"
                required
                bind:value={relVersion}
                placeholder="1.2.0"
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label class="block text-[11px] text-slate-600 dark:text-slate-400">
              Channel
              <select
                bind:value={relChannel}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="npm">npm</option>
                <option value="jsr">JSR</option>
                <option value="jsdelivr">jsDelivr</option>
                <option value="umd">UMD / unpkg</option>
                <option value="rubygems">RubyGems</option>
                <option value="pypi">PyPI</option>
                <option value="cargo">Cargo</option>
                <option value="composer">Composer</option>
                <option value="nuget">NuGet</option>
                <option value="choco">Chocolatey</option>
                <option value="psgallery">PSGallery</option>
              </select>
            </label>
            <label class="block text-[11px] text-slate-600 dark:text-slate-400">
              Date
              <input
                type="date"
                bind:value={relDate}
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label class="block text-[11px] text-slate-600 dark:text-slate-400">
              Size (KB, optional)
              <input
                type="number"
                min="0"
                bind:value={relSizeKb}
                placeholder="42"
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
            <label class="block text-[11px] text-slate-600 sm:col-span-2 dark:text-slate-400">
              Release Notes
              <input
                type="text"
                bind:value={relNotes}
                placeholder="Changelog summary..."
                class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </label>
          </div>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              onclick={() => (activeForm = 'none')}
              class="rounded px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              class="rounded bg-[var(--accent-600)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer transition-colors"
            >
              Save Release
            </button>
          </div>
        </form>
      {/if}

      {#if activeForm === 'snapshot'}
        <form onsubmit={submitSnapshot} class="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <div class="text-xs font-semibold text-slate-900 dark:text-slate-100">Log Daily Hit Snapshot</div>
          {#if ecosystem === 'javascript'}
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <label class="block text-[11px] text-slate-600 sm:col-span-1 dark:text-slate-400">
                Date
                <input
                  type="date"
                  bind:value={snapDate}
                  class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                npm
                <input type="number" min="0" bind:value={snapNpm} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                JSR
                <input type="number" min="0" bind:value={snapJsr} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                jsDelivr
                <input type="number" min="0" bind:value={snapJsd} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                UMD
                <input type="number" min="0" bind:value={snapUmd} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
            </div>
          {:else}
            <div class="grid grid-cols-2 gap-3">
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                Date
                <input type="date" bind:value={snapDate} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
              <label class="block text-[11px] text-slate-600 dark:text-slate-400">
                {channelLabel(primaryChannel)} Downloads
                <input type="number" min="0" bind:value={snapSingle} class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </label>
            </div>
          {/if}
          <div class="flex justify-end gap-2">
            <button
              type="button"
              onclick={() => (activeForm = 'none')}
              class="rounded px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              class="rounded bg-[var(--accent-600)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer transition-colors"
            >
              Save Snapshot
            </button>
          </div>
        </form>
      {/if}

      <!-- Release Timeline -->
      <div>
        <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Release History ({pkg.releases.length})
        </h3>
        {#if pkg.releases.length === 0}
          <p class="mt-2 text-xs text-slate-500 dark:text-slate-400">No releases logged yet.</p>
        {:else}
          <div class="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {#each pkg.releases as rel (rel.id)}
              {@const isOpen = expandedReleaseId === rel.id}
              <div class="px-3.5 py-2.5 text-xs">
                <button
                  type="button"
                  onclick={() => (expandedReleaseId = isOpen ? null : rel.id)}
                  class="flex w-full items-start justify-between gap-4 text-left cursor-pointer"
                >
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                        v{rel.version}
                      </span>
                      <span class="text-slate-600 dark:text-slate-300">{channelLabel(rel.channel)}</span>
                      {#if rel.sizeKb}
                        <span class="text-slate-400">·</span>
                        <span class="font-mono text-[11px] text-slate-500 tabular-nums">{rel.sizeKb} KB</span>
                      {/if}
                      {#if rel.notes}
                        <span class="text-[10px] font-medium text-[var(--accent-text)]">
                          {isOpen ? 'Hide notes' : 'View notes'}
                        </span>
                      {/if}
                    </div>
                  </div>
                  <span class="font-mono text-[11px] text-slate-400 tabular-nums shrink-0 dark:text-slate-500">
                    {rel.date}
                  </span>
                </button>
                {#if isOpen && rel.notes}
                  <div class="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                    {@html renderSafeMarkdown(rel.notes)}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>

    <!-- Footer Delete -->
    <div class="flex items-center justify-between border-t border-slate-200 px-6 py-3 dark:border-slate-800">
      {#if !confirmDelete}
        <button
          type="button"
          onclick={() => (confirmDelete = true)}
          class="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400 cursor-pointer"
        >
          <Trash2 class="h-3.5 w-3.5" /> Remove Package
        </button>
      {:else}
        <div class="flex items-center gap-2">
          <span class="text-xs text-rose-600 dark:text-rose-400">Remove from local storage?</span>
          <button
            type="button"
            onclick={() => onDeletePackage(pkg.id)}
            class="rounded bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 cursor-pointer"
          >
            Confirm Remove
          </button>
          <button
            type="button"
            onclick={() => (confirmDelete = false)}
            class="rounded px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      {/if}
      <button
        type="button"
        onclick={onClose}
        class="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      >
        Done
      </button>
    </div>
  </aside>
</div>
