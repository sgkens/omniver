<script lang="ts">
  import {
    Activity,
    BookOpen,
    Boxes,
    FileCode2,
    GitCompareArrows,
    LayoutDashboard,
    Moon,
    Plus,
    RefreshCw,
    Search,
    Sun,
    Tag,
  } from 'lucide-svelte';
  import { onMount } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import type { Ecosystem, PackageRecord } from '../lib/types';
  import {
    computePackageStats,
    ecosystemLabel,
    formatCompact,
    inferEcosystem,
  } from '../lib/utils';

  type NavView = 'overview' | 'packages' | 'compare' | 'releases' | 'stats' | 'docs';

  interface Props {
    packages: PackageRecord[];
    dark: boolean;
    isOnline: boolean;
    onClose: () => void;
    onNavigate: (view: NavView, eco?: Ecosystem) => void;
    onSelectPackage: (pkg: PackageRecord) => void;
    onOpenAddModal: (tab?: 'single' | 'discover' | 'manifest') => void;
    onSyncAll: () => void;
    onToggleTheme: () => void;
  }

  let {
    packages,
    dark,
    isOnline,
    onClose,
    onNavigate,
    onSelectPackage,
    onOpenAddModal,
    onSyncAll,
    onToggleTheme,
  }: Props = $props();

  let query = $state('');
  let activeIndex = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);

  onMount(() => {
    inputEl?.focus();
  });

  interface PaletteItem {
    id: string;
    group: 'Action' | 'Navigation' | 'Package';
    title: string;
    subtitle: string;
    run: () => void;
    kind: string;
  }

  const allItems = $derived.by((): PaletteItem[] => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    const navActions: PaletteItem[] = [
      {
        id: 'nav-overview',
        group: 'Navigation',
        title: 'Go to Overview',
        subtitle: 'KPIs, Daily & Month-on-Month charts, and Pulse Alerts',
        kind: 'overview',
        run: () => {
          onNavigate('overview');
          onClose();
        },
      },
      {
        id: 'nav-packages',
        group: 'Navigation',
        title: 'Go to Tracked Packages',
        subtitle: 'Filterable table, time windows, and bulk actions',
        kind: 'packages',
        run: () => {
          onNavigate('packages');
          onClose();
        },
      },
      {
        id: 'nav-compare',
        group: 'Navigation',
        title: 'Go to Compare View',
        subtitle: 'Side-by-side same-ecosystem benchmarks',
        kind: 'compare',
        run: () => {
          onNavigate('compare');
          onClose();
        },
      },
      {
        id: 'nav-releases',
        group: 'Navigation',
        title: 'Go to Releases Timeline',
        subtitle: 'Published versions and GitHub/GitLab release notes',
        kind: 'releases',
        run: () => {
          onNavigate('releases');
          onClose();
        },
      },
      {
        id: 'nav-stats',
        group: 'Navigation',
        title: 'Go to App Stats',
        subtitle: 'Site API fetch telemetry, transport split, latency, and cache health',
        kind: 'stats',
        run: () => {
          onNavigate('stats');
          onClose();
        },
      },
      {
        id: 'nav-docs',
        group: 'Navigation',
        title: 'Go to Docs & GitLab Pages',
        subtitle: 'Scheduled CI YAML, badge generator, CSV & JSON backups',
        kind: 'docs',
        run: () => {
          onNavigate('docs');
          onClose();
        },
      },
      {
        id: 'act-add',
        group: 'Action',
        title: 'Track New Package',
        subtitle: 'Add a package across 8 ecosystems',
        kind: 'add',
        run: () => {
          onClose();
          onOpenAddModal('single');
        },
      },
      {
        id: 'act-manifest',
        group: 'Action',
        title: 'Import Project Manifest / Lockfile',
        subtitle: 'Batch import from package.json, Cargo.toml, requirements.txt, Gemfile, .csproj',
        kind: 'manifest',
        run: () => {
          onClose();
          onOpenAddModal('manifest');
        },
      },
      {
        id: 'act-sync',
        group: 'Action',
        title: isOnline ? 'Sync All Packages Live' : 'Sync All (Requires Network)',
        subtitle: 'Fetch downloads, OSV advisories, bundle sizes & repo health',
        kind: 'sync',
        run: () => {
          onClose();
          if (isOnline) onSyncAll();
        },
      },
      {
        id: 'act-theme',
        group: 'Action',
        title: dark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        subtitle: 'Toggle dashboard appearance',
        kind: 'theme',
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    const pkgItems: PaletteItem[] = packages.map((pkg) => {
      const stats = computePackageStats(pkg, 30);
      const eco = inferEcosystem(pkg);
      return {
        id: `pkg-${pkg.id}`,
        group: 'Package',
        title: pkg.name,
        subtitle: `${ecosystemLabel(eco)} · v${pkg.latestVersion} · ${formatCompact(stats.total30d)} / 30d`,
        kind: 'package',
        run: () => {
          onSelectPackage(pkg);
          onClose();
        },
      };
    });

    const combined = [...pkgItems, ...navActions];
    if (!q) {
      return [...navActions.slice(0, 6), ...pkgItems.slice(0, 8), ...navActions.slice(6)];
    }

    return combined
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q)
      )
      .slice(0, 14);
  });

  $effect(() => {
    const len = allItems.length;
    if (activeIndex >= len) activeIndex = Math.max(0, len - 1);
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (allItems.length > 0) activeIndex = (activeIndex + 1) % allItems.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (allItems.length > 0) activeIndex = (activeIndex - 1 + allItems.length) % allItems.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      allItems[activeIndex]?.run();
    }
  }
</script>

<div
  transition:fade={{ duration: 120 }}
  class="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 px-4 pt-[12vh] backdrop-blur-[1px]"
  role="dialog"
  aria-modal="true"
  aria-label="Command palette"
  tabindex="-1"
  onkeydown={handleKeydown}
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
>
  <div
    transition:fly={{ y: -8, duration: 150, easing: cubicOut }}
    class="w-full max-w-lg overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
  >
    <div class="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
      <Search class="h-4 w-4 text-slate-400 shrink-0" />
      <input
        bind:this={inputEl}
        type="text"
        bind:value={query}
        onkeydown={handleKeydown}
        placeholder="Jump to package, view, import manifest, or run command..."
        class="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
      />
      <kbd class="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
        ESC
      </kbd>
    </div>

    <div class="smooth-scroll max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
      {#if allItems.length === 0}
        <div class="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No matching packages or commands.
        </div>
      {:else}
        {#each allItems as item, idx (item.id)}
          <button
            type="button"
            onclick={() => item.run()}
            onmouseenter={() => (activeIndex = idx)}
            class="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors cursor-pointer {idx === activeIndex
              ? 'bg-[var(--accent-soft)] text-slate-900 dark:text-white'
              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <span class="text-slate-400 shrink-0">
                {#if item.kind === 'overview'}
                  <LayoutDashboard class="h-3.5 w-3.5" />
                {:else if item.kind === 'packages'}
                  <Boxes class="h-3.5 w-3.5" />
                {:else if item.kind === 'compare'}
                  <GitCompareArrows class="h-3.5 w-3.5" />
                {:else if item.kind === 'releases'}
                  <Tag class="h-3.5 w-3.5" />
                {:else if item.kind === 'stats'}
                  <Activity class="h-3.5 w-3.5" />
                {:else if item.kind === 'docs'}
                  <BookOpen class="h-3.5 w-3.5" />
                {:else if item.kind === 'manifest'}
                  <FileCode2 class="h-3.5 w-3.5" />
                {:else if item.kind === 'add'}
                  <Plus class="h-3.5 w-3.5" />
                {:else if item.kind === 'sync'}
                  <RefreshCw class="h-3.5 w-3.5" />
                {:else if item.kind === 'theme'}
                  {#if dark}
                    <Sun class="h-3.5 w-3.5" />
                  {:else}
                    <Moon class="h-3.5 w-3.5" />
                  {/if}
                {:else}
                  <Boxes class="h-3.5 w-3.5 text-[var(--accent-text)]" />
                {/if}
              </span>
              <div class="min-w-0">
                <div class="truncate font-medium text-slate-900 dark:text-slate-100 {item.kind === 'package' ? 'font-mono' : ''}">
                  {item.title}
                </div>
                <div class="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {item.subtitle}
                </div>
              </div>
            </div>
            <span class="font-mono text-[10px] text-slate-400 shrink-0 dark:text-slate-500">
              {item.group}
            </span>
          </button>
        {/each}
      {/if}
    </div>
  </div>
</div>
