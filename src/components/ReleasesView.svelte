<script lang="ts">
  import {
    BookOpen,
    ChevronDown,
    ChevronUp,
    ExternalLink,
    FileText,
    GitBranch,
    Package,
    Search,
  } from 'lucide-svelte';
  import { inView, sentinelObserve } from '../lib/actions';
  import type { PackageRecord, RegistryChannel } from '../lib/types';
  import {
    changelogUrlForPackage,
    channelLabel,
    packageRegistryUrl,
    renderSafeMarkdown,
    safeExternalUrl,
  } from '../lib/utils';

  interface Props {
    packages: PackageRecord[];
    activeChannel: RegistryChannel | 'all';
    onSelectPackage: (pkg: PackageRecord) => void;
  }

  let { packages, activeChannel, onSelectPackage }: Props = $props();
  let query = $state('');
  let visibleLimit = $state(30);
  let expandedReleaseId = $state<string | null>(null);

  $effect(() => {
    const _deps = [packages.length, activeChannel, query];
    void _deps;
    visibleLimit = 30;
  });

  const items = $derived.by(() => {
    const rows: Array<{
      pkg: PackageRecord;
      id: string;
      version: string;
      date: string;
      channel: RegistryChannel;
      sizeKb?: number;
      notes?: string;
    }> = [];

    const q = query.trim().toLowerCase();

    for (const pkg of packages) {
      for (const rel of pkg.releases) {
        if (activeChannel !== 'all' && rel.channel !== activeChannel) continue;
        if (
          q &&
          !pkg.name.toLowerCase().includes(q) &&
          !rel.version.toLowerCase().includes(q) &&
          !(rel.notes ?? '').toLowerCase().includes(q)
        ) {
          continue;
        }
        rows.push({
          pkg,
          id: rel.id,
          version: rel.version,
          date: rel.date,
          channel: rel.channel,
          sizeKb: rel.sizeKb,
          notes: rel.notes,
        });
      }
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  });

  const visibleItems = $derived(items.slice(0, visibleLimit));
  const hasMoreItems = $derived(items.length > visibleLimit);

  function loadMore() {
    if (visibleLimit < items.length) {
      visibleLimit = Math.min(items.length, visibleLimit + 30);
    }
  }
</script>

<section use:inView class="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
  <div class="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
    <div>
      <h2 class="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
        Release Timeline
      </h2>
      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        {items.length} published {items.length === 1 ? 'release' : 'releases'} stored across tracked scopes & channels
      </p>
    </div>

    <div class="relative w-full sm:w-64">
      <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        bind:value={query}
        placeholder="Search version, package, notes..."
        class="h-9 w-full rounded-md border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[var(--accent-500)] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
      />
    </div>
  </div>

  {#if items.length === 0}
    <div class="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
      No releases match the active filter. Click any package to log a release or sync live.
    </div>
  {:else}
    <div class="divide-y divide-slate-100 dark:divide-slate-800/80">
      {#each visibleItems as row (row.id)}
        {@const isExpanded = expandedReleaseId === row.id}
        {@const safeDocs = safeExternalUrl(row.pkg.homepage)}
        {@const safeRepo = safeExternalUrl(row.pkg.repository)}
        {@const changelogLink = changelogUrlForPackage(safeRepo)}
        {@const regLink = packageRegistryUrl(row.pkg)}
        {@const repoLabel = safeRepo?.includes('gitlab.com') ? 'GitLab' : safeRepo?.includes('github.com') ? 'GitHub' : 'Repo'}
        <div class="px-5 py-3 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <button
              type="button"
              onclick={() => (expandedReleaseId = isExpanded ? null : row.id)}
              class="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {row.pkg.name}
                </span>
                <span class="rounded border border-[var(--accent-500)]/30 bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-text)]">
                  v{row.version}
                </span>
                <span class="text-slate-600 dark:text-slate-300">{channelLabel(row.channel)}</span>
                {#if row.sizeKb}
                  <span class="text-slate-400">·</span>
                  <span class="font-mono text-[11px] text-slate-500 tabular-nums">{row.sizeKb} KB</span>
                {/if}
              </div>
              {#if row.notes && !isExpanded}
                <p class="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {row.notes.replace(/\r?\n+/g, ' ').replace(/[#*`]/g, '')}
                </p>
              {/if}
            </button>

            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <span class="mr-1 font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                {row.date}
              </span>
              <button
                type="button"
                onclick={() => (expandedReleaseId = isExpanded ? null : row.id)}
                class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FileText class="h-3 w-3" />
                Notes
                {#if isExpanded}
                  <ChevronUp class="h-3 w-3" />
                {:else}
                  <ChevronDown class="h-3 w-3" />
                {/if}
              </button>
              {#if changelogLink}
                <a
                  href={changelogLink}
                  target="_blank"
                  rel="noreferrer"
                  title="Open upstream Changelog / Releases"
                  class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-[var(--accent-text)] dark:border-slate-700 dark:text-slate-300"
                >
                  <FileText class="h-3 w-3" /> Changelog <ExternalLink class="h-2.5 w-2.5" />
                </a>
              {/if}
              {#if safeDocs}
                <a
                  href={safeDocs}
                  target="_blank"
                  rel="noreferrer"
                  title="Open Documentation"
                  class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-[var(--accent-text)] dark:border-slate-700 dark:text-slate-300"
                >
                  <BookOpen class="h-3 w-3" /> Docs
                </a>
              {/if}
              {#if safeRepo}
                <a
                  href={safeRepo}
                  target="_blank"
                  rel="noreferrer"
                  title="Open {repoLabel} Repository"
                  class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-[var(--accent-text)] dark:border-slate-700 dark:text-slate-300"
                >
                  <GitBranch class="h-3 w-3" /> {repoLabel}
                </a>
              {/if}
              {#if regLink}
                <a
                  href={regLink.url}
                  target="_blank"
                  rel="noreferrer"
                  title="Open on {regLink.label}"
                  class="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-[var(--accent-text)] dark:border-slate-700 dark:text-slate-300"
                >
                  <Package class="h-3 w-3" /> {regLink.label}
                </a>
              {/if}
              <button
                type="button"
                onclick={() => onSelectPackage(row.pkg)}
                class="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] dark:border-slate-700 cursor-pointer"
              >
                Inspect
              </button>
            </div>
          </div>

          {#if isExpanded}
            <div class="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              {#if row.notes}
                {@html renderSafeMarkdown(row.notes)}
              {:else}
                <p class="text-[11px] text-slate-500 dark:text-slate-400">
                  No release notes stored for v{row.version}.
                  {#if changelogLink}
                    Check the <a href={changelogLink} target="_blank" rel="noreferrer" class="text-[var(--accent-text)] underline">upstream changelog</a> for details.
                  {/if}
                </p>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if hasMoreItems}
      <div
        use:sentinelObserve={loadMore}
        class="border-t border-slate-100 px-5 py-2.5 text-center text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500"
      >
        Showing {visibleItems.length} of {items.length} releases...
      </div>
    {/if}
  {/if}
</section>
