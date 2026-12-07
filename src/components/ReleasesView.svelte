<script lang="ts">
  import { Search } from 'lucide-svelte';
  import { inView, sentinelObserve } from '../lib/actions';
  import type { PackageRecord, RegistryChannel } from '../lib/types';
  import { channelLabel } from '../lib/utils';

  interface Props {
    packages: PackageRecord[];
    activeChannel: RegistryChannel | 'all';
    onSelectPackage: (pkg: PackageRecord) => void;
  }

  let { packages, activeChannel, onSelectPackage }: Props = $props();
  let query = $state('');
  let visibleLimit = $state(30);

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
        <button
          type="button"
          onclick={() => onSelectPackage(row.pkg)}
          class="flex w-full items-start justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-baseline gap-2 text-xs">
              <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {row.pkg.name}
              </span>
              <span class="font-mono font-medium text-[var(--accent-text)]">
                v{row.version}
              </span>
              <span class="text-slate-400">·</span>
              <span class="text-slate-600 dark:text-slate-300">{channelLabel(row.channel)}</span>
              {#if row.sizeKb}
                <span class="text-slate-400">·</span>
                <span class="font-mono text-[11px] text-slate-500 tabular-nums">{row.sizeKb} KB</span>
              {/if}
            </div>
            {#if row.notes}
              <p class="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {row.notes}
              </p>
            {/if}
          </div>
          <span class="font-mono text-[11px] text-slate-400 tabular-nums shrink-0 dark:text-slate-500">
            {row.date}
          </span>
        </button>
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
