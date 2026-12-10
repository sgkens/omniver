<script lang="ts">
  import {
    AlertTriangle,
    ArrowDownRight,
    ArrowUpRight,
    GitCompareArrows,
    Pencil,
    Pin,
    RefreshCw,
    Search,
    ShieldAlert,
    Trash2,
  } from 'lucide-svelte';
  import { inView, sentinelObserve } from '../lib/actions';
  import type { PackageRecord, RegistryChannel } from '../lib/types';
  import {
    computePackageHealth,
    packageHasVolume,
    channelHasHistory,
    packageHasCdn,
    computePackageStats,
    formatCompact,
    formatNumber,
    formatSignedPct,
    inferEcosystem,
    primaryChannelForEcosystem,
    registryBadgeClass,
    registryColorClass,
    trendColor,
  } from '../lib/utils';

  interface Props {
    packages: PackageRecord[];
    loading?: boolean;
    syncingId?: string | null;
    dark?: boolean;
    windowDays?: 7 | 30 | 90;
    searchQuery: string;
    activeChannel: RegistryChannel | 'all';
    onWindowDaysChange?: (days: 7 | 30 | 90) => void;
    onSearchChange: (value: string) => void;
    onSelectPackage: (pkg: PackageRecord) => void;
    onEditPackage: (pkg: PackageRecord) => void;
    onSyncPackage: (pkg: PackageRecord) => void;
    onTogglePin?: (pkg: PackageRecord) => void;
    onBulkSync?: (ids: string[]) => void;
    onBulkDelete?: (ids: string[]) => void;
    onBulkScope?: (ids: string[], scope: string) => void;
    onBulkCompare?: (pkgs: PackageRecord[]) => void;
    onOpenAddModal: () => void;
    onClearFilters: () => void;
  }

  let {
    packages,
    loading = false,
    syncingId = null,
    dark = false,
    windowDays = 30,
    searchQuery,
    activeChannel,
    onWindowDaysChange,
    onSearchChange,
    onSelectPackage,
    onEditPackage,
    onSyncPackage,
    onTogglePin,
    onBulkSync,
    onBulkDelete,
    onBulkScope,
    onBulkCompare,
    onOpenAddModal,
    onClearFilters,
  }: Props = $props();

  type SortKey = 'name' | 'downloads' | 'hits' | 'trend' | 'health' | 'latest';
  let sortKey = $state<SortKey>('downloads');
  let sortAsc = $state(false);
  let selectedIds = $state<string[]>([]);
  let scopeDraft = $state('');
  let showScopeInput = $state(false);

  function setSort(key: SortKey) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = key === 'name';
    }
  }

  let visibleLimit = $state(25);

  $effect(() => {
    const _deps = [packages.length, searchQuery, activeChannel, windowDays];
    void _deps;
    visibleLimit = 25;
  });

  // Drop selected IDs that are no longer in filtered list
  $effect(() => {
    const valid = new Set(packages.map((p) => p.id));
    const filtered = selectedIds.filter((id) => valid.has(id));
    if (filtered.length !== selectedIds.length) {
      selectedIds = filtered;
    }
  });

  const enriched = $derived.by(() => {
    const rows = packages.map((pkg) => {
      const stats = computePackageStats(pkg, windowDays);
      const health = computePackageHealth(pkg);
      const latestRelease = pkg.releases[0];
      return { pkg, stats, health, latestRelease };
    });

    rows.sort((a, b) => {
      // Pinned packages stay at top unless explicitly sorting alphabetically
      const pinDiff = (b.pkg.pinned ? 1 : 0) - (a.pkg.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;

      let cmp = 0;
      switch (sortKey) {
        case 'name':
          cmp = a.pkg.name.localeCompare(b.pkg.name);
          break;
        case 'downloads':
          cmp = a.stats.total30d - b.stats.total30d;
          break;
        case 'hits': {
          const aMetric =
            inferEcosystem(a.pkg) === 'javascript'
              ? a.stats.cdnHits30d
              : (a.pkg.lifetimeDownloads ?? 0);
          const bMetric =
            inferEcosystem(b.pkg) === 'javascript'
              ? b.stats.cdnHits30d
              : (b.pkg.lifetimeDownloads ?? 0);
          cmp = aMetric - bMetric;
          break;
        }
        case 'trend':
          cmp = a.stats.trendPct - b.stats.trendPct;
          break;
        case 'health':
          cmp = a.health.score - b.health.score;
          break;
        case 'latest':
          cmp = (a.latestRelease?.date ?? '').localeCompare(b.latestRelease?.date ?? '');
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return rows;
  });

  const visibleRows = $derived(enriched.slice(0, visibleLimit));
  const hasMoreRows = $derived(enriched.length > visibleLimit);
  const hasJsPackages = $derived(enriched.some((r) => inferEcosystem(r.pkg) === 'javascript'));
  const hasNonJsPackages = $derived(enriched.some((r) => inferEcosystem(r.pkg) !== 'javascript'));
  const selectedSet = $derived(new Set(selectedIds));
  const selectedPackages = $derived(packages.filter((p) => selectedSet.has(p.id)));
  const allVisibleSelected = $derived(
    visibleRows.length > 0 && visibleRows.every((r) => selectedSet.has(r.pkg.id))
  );
  const canBulkCompare = $derived.by(() => {
    if (selectedPackages.length < 2) return false;
    const ecos = new Set(selectedPackages.map((p) => inferEcosystem(p)));
    return ecos.size === 1;
  });

  function toggleRowSelection(id: string) {
    if (selectedSet.has(id)) {
      selectedIds = selectedIds.filter((x) => x !== id);
    } else {
      selectedIds = [...selectedIds, id];
    }
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      const visibleIds = new Set(visibleRows.map((r) => r.pkg.id));
      selectedIds = selectedIds.filter((id) => !visibleIds.has(id));
    } else {
      const merged = new Set(selectedIds);
      for (const r of visibleRows) merged.add(r.pkg.id);
      selectedIds = Array.from(merged);
    }
  }

  function loadMoreRows() {
    if (visibleLimit < enriched.length) {
      visibleLimit = Math.min(enriched.length, visibleLimit + 25);
    }
  }

  function sparkPoints(values: number[]): string {
    if (values.length === 0) return '';
    const max = Math.max(1, ...values);
    const min = Math.min(...values);
    const span = Math.max(1, max - min);
    const w = 68;
    const h = 20;
    return values
      .map((v, i) => {
        const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
        const y = h - 2 - ((v - min) / span) * (h - 4);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }

  function channelEntries(pkg: PackageRecord): Array<{ key: RegistryChannel; label: string }> {
    const out: Array<{ key: RegistryChannel; label: string }> = [];
    for (const [k, v] of Object.entries(pkg.channels)) {
      if (v) out.push({ key: k as RegistryChannel, label: k });
    }
    return out;
  }

  function channelVolume(stats: ReturnType<typeof computePackageStats>): number {
    if (activeChannel === 'npm') return stats.npm30d;
    if (activeChannel === 'jsr') return stats.jsr30d;
    if (activeChannel === 'jsdelivr') return stats.jsdelivr30d;
    if (activeChannel === 'umd') return stats.umd30d;
    if (activeChannel === 'rubygems') return stats.rubygems30d;
    if (activeChannel === 'pypi') return stats.pypi30d;
    if (activeChannel === 'cargo') return stats.cargo30d;
    if (activeChannel === 'composer') return stats.composer30d;
    if (activeChannel === 'nuget') return stats.nuget30d;
    if (activeChannel === 'choco') return stats.choco30d;
    if (activeChannel === 'psgallery') return stats.psgallery30d;
    return stats.total30d;
  }

  function applyBulkScope(e: SubmitEvent) {
    e.preventDefault();
    if (!scopeDraft.trim() || selectedIds.length === 0) return;
    onBulkScope?.(selectedIds, scopeDraft.trim());
    scopeDraft = '';
    showScopeInput = false;
  }
</script>

<section use:inView={{ delay: 40 }} class="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
  <div class="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
    <div>
      <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
        Package Statistics
      </h2>
      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        {enriched.length} {enriched.length === 1 ? 'library' : 'libraries'} tracked · {windowDays}d telemetry window
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      {#if onWindowDaysChange}
        <div
          class="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950"
          role="group"
          aria-label="Table telemetry window"
        >
          {#each [7, 30, 90] as d}
            <button
              type="button"
              onclick={() => onWindowDaysChange(d as 7 | 30 | 90)}
              class="rounded px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer {windowDays === d
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
            >
              {d}d
            </button>
          {/each}
        </div>
      {/if}

      <div class="relative w-full sm:w-60">
        <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={searchQuery}
          oninput={(e) => onSearchChange((e.currentTarget as HTMLInputElement).value)}
          placeholder="Filter packages or @scope..."
          class="h-9 w-full rounded-md border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[var(--accent-500)] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
        />
      </div>
    </div>
  </div>

  <!-- Contextual Bulk Actions Bar -->
  {#if selectedIds.length > 0}
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[var(--accent-soft)] px-5 py-2.5 text-xs dark:border-slate-800">
      <div class="flex items-center gap-2 font-medium text-[var(--accent-text)]">
        <span class="font-mono tabular-nums">{selectedIds.length}</span>
        <span>selected</span>
        <button
          type="button"
          onclick={() => (selectedIds = [])}
          class="ml-1 text-[11px] text-slate-500 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
        >
          Clear
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        {#if onBulkSync}
          <button
            type="button"
            onclick={() => onBulkSync(selectedIds)}
            class="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw class="h-3 w-3" /> Sync Selected
          </button>
        {/if}

        {#if onBulkCompare && canBulkCompare}
          <button
            type="button"
            onclick={() => onBulkCompare(selectedPackages)}
            class="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <GitCompareArrows class="h-3 w-3" /> Compare ({selectedPackages.length})
          </button>
        {/if}

        {#if onBulkScope}
          {#if showScopeInput}
            <form onsubmit={applyBulkScope} class="inline-flex items-center gap-1">
              <input
                type="text"
                bind:value={scopeDraft}
                placeholder="New scope..."
                class="h-7 w-32 rounded border border-slate-300 bg-white px-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                class="rounded bg-[var(--accent-600)] px-2 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer"
              >
                Apply
              </button>
            </form>
          {:else}
            <button
              type="button"
              onclick={() => (showScopeInput = true)}
              class="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Set Scope
            </button>
          {/if}
        {/if}

        {#if onBulkDelete}
          <button
            type="button"
            onclick={() => {
              const copy = [...selectedIds];
              selectedIds = [];
              onBulkDelete(copy);
            }}
            class="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/50 cursor-pointer"
          >
            <Trash2 class="h-3 w-3" /> Remove
          </button>
        {/if}
      </div>
    </div>
  {/if}

  {#if loading}
    <div class="divide-y divide-slate-100 px-5 dark:divide-slate-800">
      {#each [1, 2, 3, 4] as _}
        <div class="flex h-11 items-center justify-between gap-4 py-2">
          <div class="h-3.5 w-44 animate-pulse rounded bg-slate-200 dark:bg-slate-800"></div>
          <div class="h-3.5 w-24 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70"></div>
          <div class="h-3.5 w-20 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70"></div>
        </div>
      {/each}
    </div>
  {:else if enriched.length === 0}
    <div class="flex flex-col items-center justify-center px-6 py-12 text-center">
      <p class="text-sm font-medium text-slate-900 dark:text-slate-100">
        No matching packages found
      </p>
      <p class="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
        Track a package across npm, JSR, jsDelivr, UMD, RubyGems, PyPI, Cargo, Composer, NuGet, Chocolatey, or PSGallery, or clear your current filter.
      </p>
      <div class="mt-4 flex items-center gap-3">
        <button
          type="button"
          onclick={onClearFilters}
          class="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          Clear Filters
        </button>
        <button
          type="button"
          onclick={onOpenAddModal}
          class="rounded-md bg-[var(--accent-600)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-700)] cursor-pointer"
        >
          Track First Package
        </button>
      </div>
    </div>
  {:else}
    <div class="smooth-scroll overflow-x-auto">
      <table class="w-full border-collapse text-left text-xs">
        <thead>
          <tr class="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <th class="w-9 py-2.5 pl-4 pr-1">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onchange={toggleSelectAllVisible}
                aria-label="Select all visible packages"
                class="rounded border-slate-300 cursor-pointer"
              />
            </th>
            <th class="py-2.5 pr-4 pl-2 font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('name')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                Package {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="px-3 py-2.5 font-medium whitespace-nowrap">Registries</th>
            <th class="px-3 py-2.5 font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('latest')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                Release {sortKey === 'latest' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('downloads')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                {windowDays}d Volume {sortKey === 'downloads' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('hits')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                {!hasNonJsPackages ? 'CDN Hits' : !hasJsPackages ? 'Lifetime' : 'CDN / Lifetime'} {sortKey === 'hits' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('health')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                Health {sortKey === 'health' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="px-3 py-2.5 text-right font-medium whitespace-nowrap">
              <button type="button" onclick={() => setSort('trend')} class="hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer">
                Trend {sortKey === 'trend' ? (sortAsc ? '↑' : '↓') : ''}
              </button>
            </th>
            <th class="py-2.5 pr-5 pl-3 text-right font-medium whitespace-nowrap">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80">
          {#each visibleRows as { pkg, stats, health, latestRelease } (pkg.id)}
            {@const rowEco = inferEcosystem(pkg)}
            {@const vol = channelVolume(stats)}
            {@const hasVolume = activeChannel === 'all' ? packageHasVolume(pkg, windowDays) : channelHasHistory(pkg, activeChannel, windowDays)}
            {@const up = stats.trendPct >= 0}
            {@const tColor = trendColor(stats.trendPct, dark)}
            {@const advCount = pkg.advisories?.length ?? 0}
            <tr
              onclick={() => onSelectPackage(pkg)}
              class="group cursor-pointer transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-800/50 {selectedSet.has(pkg.id)
                ? 'bg-[var(--accent-soft)]/50'
                : ''}"
            >
              <td class="py-2.5 pl-4 pr-1" onclick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={selectedSet.has(pkg.id)}
                  onchange={() => toggleRowSelection(pkg.id)}
                  aria-label="Select {pkg.name}"
                  class="rounded border-slate-300 cursor-pointer"
                />
              </td>
              <td class="py-2.5 pr-4 pl-2">
                <div class="flex items-center gap-1.5">
                  {#if pkg.pinned}
                    <Pin class="h-3 w-3 text-[var(--accent-text)] shrink-0" />
                  {/if}
                  <span class="font-mono text-[13px] font-medium text-slate-900 transition-colors group-hover:text-[var(--accent-text)] dark:text-slate-100">
                    {pkg.name}
                  </span>
                  <span class="text-[11px] text-slate-400 dark:text-slate-500">
                    {pkg.scope}
                  </span>
                </div>
                <div class="mt-0.5 max-w-xs truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {pkg.description || 'No description'}
                </div>
              </td>
              <td class="px-3 py-2.5 text-[11px] whitespace-nowrap">
                <div class="flex flex-wrap items-center gap-1">
                  {#each channelEntries(pkg) as ch}
                    <span class="inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium {registryBadgeClass(ch.key)}">
                      {ch.label}
                    </span>
                  {/each}
                </div>
              </td>
              <td class="px-3 py-2.5 whitespace-nowrap">
                <div class="font-mono text-slate-900 tabular-nums dark:text-slate-100">
                  {pkg.latestVersion ? `v${pkg.latestVersion}` : 'Unknown'}
                </div>
                <div class="font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                  {latestRelease?.date ?? (pkg.lastSyncedAt ? 'Release date unavailable' : pkg.lastSyncAttemptAt ? 'Sync needs attention' : 'Awaiting first sync')}
                </div>
              </td>
              <td
                class="px-3 py-2.5 text-right font-mono font-medium tabular-nums whitespace-nowrap {registryColorClass(primaryChannelForEcosystem(rowEco))}"
                title={!hasVolume ? 'Daily history unavailable for this period' : formatNumber(vol)}
              >
                {!hasVolume ? '—' : formatCompact(vol)}
              </td>
              <td
                class="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-300"
                title={rowEco === 'javascript'
                  ? (packageHasCdn(pkg, windowDays) ? formatNumber(stats.cdnHits30d) : 'CDN history unavailable for this period')
                  : pkg.lifetimeDownloads
                    ? `${formatNumber(pkg.lifetimeDownloads)} lifetime downloads (CDN N/A)`
                    : 'CDN hits N/A for this ecosystem'}
              >
                {rowEco === 'javascript'
                  ? (packageHasCdn(pkg, windowDays) ? formatCompact(stats.cdnHits30d) : '—')
                  : pkg.lifetimeDownloads
                    ? formatCompact(pkg.lifetimeDownloads)
                    : '—'}
              </td>
              <td class="px-3 py-2.5 text-right font-mono whitespace-nowrap tabular-nums">
                <span class="inline-flex items-center justify-end gap-1" title="{health.status} ({pkg.lastSyncedAt || pkg.releases.length ? health.score : '—'}/100)">
                  {#if advCount > 0}
                    <ShieldAlert class="h-3.5 w-3.5 text-rose-500" />
                  {:else if pkg.deprecated}
                    <AlertTriangle class="h-3.5 w-3.5 text-amber-500" />
                  {/if}
                  <span
                    class="text-[11px] font-semibold {health.score >= 75
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : health.score >= 50
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'}"
                  >
                    {pkg.lastSyncedAt || pkg.releases.length ? health.score : '—'}
                  </span>
                </span>
              </td>
              <td class="px-3 py-2.5 text-right whitespace-nowrap">
                <div class="inline-flex items-center justify-end gap-2.5">
                  <svg width="68" height="20" viewBox="0 0 68 20" class="hidden md:block shrink-0" aria-hidden="true">
                    <polyline
                      fill="none"
                      stroke={tColor}
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      points={sparkPoints(stats.sparkline)}
                    />
                  </svg>
                  <span
                    class="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold tabular-nums"
                    style="color: {tColor}"
                  >
                    {#if up}
                      <ArrowUpRight class="h-3 w-3" />
                    {:else}
                      <ArrowDownRight class="h-3 w-3" />
                    {/if}
                    {hasVolume ? formatSignedPct(stats.trendPct) : '—'}
                  </span>
                </div>
              </td>
              <td class="py-2.5 pr-5 pl-3 text-right whitespace-nowrap">
                <div class="inline-flex items-center justify-end gap-1">
                  {#if onTogglePin}
                    <button
                      type="button"
                      onclick={(e) => {
                        e.stopPropagation();
                        onTogglePin(pkg);
                      }}
                      title={pkg.pinned ? 'Unpin package' : 'Pin package to top'}
                      aria-label="{pkg.pinned ? 'Unpin' : 'Pin'} {pkg.name}"
                      class="inline-flex h-7 w-7 items-center justify-center rounded border transition-colors cursor-pointer {pkg.pinned
                        ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'border-slate-200 text-slate-400 hover:border-slate-300 hover:bg-white hover:text-slate-700 dark:border-slate-700 dark:text-slate-500 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200'}"
                    >
                      <Pin class="h-3.5 w-3.5" />
                    </button>
                  {/if}
                  <button
                    type="button"
                    onclick={(e) => {
                      e.stopPropagation();
                      onEditPackage(pkg);
                    }}
                    title="Edit package settings & channels"
                    aria-label="Edit {pkg.name}"
                    class="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:border-slate-300 hover:bg-white hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <Pencil class="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onclick={(e) => {
                      e.stopPropagation();
                      onSyncPackage(pkg);
                    }}
                    disabled={syncingId === pkg.id}
                    title="Sync live stats from registries"
                    aria-label="Sync {pkg.name}"
                    class="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:border-slate-300 hover:bg-white hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <RefreshCw class="h-3.5 w-3.5 {syncingId === pkg.id ? 'animate-spin' : ''}" />
                  </button>
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if hasMoreRows}
      <div
        use:sentinelObserve={loadMoreRows}
        class="border-t border-slate-100 px-5 py-2.5 text-center text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500"
      >
        Showing {visibleRows.length} of {enriched.length} packages...
      </div>
    {/if}
  {/if}
</section>
