<script lang="ts">
  import {
    Activity,
    AlertTriangle,
    FileUp,
    Boxes,
    Braces,
    Code2,
    Cpu,
    Download,
    Gem,
    GitCompareArrows,
    Layers,
    LayoutDashboard,
    Menu,
    Moon,
    Package,
    PanelLeftClose,
    PanelLeftOpen,
    Pin,
    Plus,
    RefreshCw,
    Search,
    Server,
    Settings,
    ShieldAlert,
    Sun,
    Tag,
    Terminal,
    WifiOff,
    X,
  } from 'lucide-svelte';
  import { onMount } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import { registerSW } from 'virtual:pwa-register';
  import CommandPalette from './components/CommandPalette.svelte';
  import PackageTable from './components/PackageTable.svelte';
  import OmniverLogo from './components/OmniverLogo.svelte';
  import SettingsPopover from './components/SettingsPopover.svelte';
  import TrackPackageModal from './components/TrackPackageModal.svelte';
  import { animateStat, inView, setupGlobalScrollVisibility } from './lib/actions';
  import {
    importArchiveData,
    loadAggregatedDailySeries,
    loadAggregatedMonthlySource,
  } from './lib/historyArchive';
  import { syncPackageLive, syncPackagesWithPool } from './lib/registries';
  import {
    cancelServerBackgroundSync,
    clearAllArchiveStores,
    deletePackageFromStorage,
    estimateStorageBreakdown,
    fetchPackageDetailFromServer,
    getActiveStorageBackend,
    getServerBackgroundSyncStatus,
    getServerPaginationMeta,
    getServerWriteToken,
    loadPackagesFromStorage,
    loadSettings,
    probeServerStorage,
    purgePackagesArchive,
    queryServerPackagesPage,
    saveAllPackagesToStorage,
    saveSettings,
    setServerWriteToken,
    startServerBackgroundSync,
    testServerWebhookAlerts,
    updateServerSyncSchedule,
    upsertPackageInStorage,
    upsertPackagesBatchInStorage,
    type ServerSyncStatusInfo,
  } from './lib/storage';
  import { ACCENT_PRESETS, applyThemeAndAccent, isDarkTheme } from './lib/theme';
  import type {
    AccentColor,
    AppSettings,
    DailyMetricPoint,
    Ecosystem,
    HistoryDailyRow,
    PackageRecord,
    RegistryChannel,
    SnapshotBundle,
    StorageBackendInfo,
    StorageBreakdown,
  } from './lib/types';
  import {
    channelLabel,
    computePackageHealth,
    computePackageStats,
    ecosystemLabel,
    ecosystemSupportsCdn,
    formatCompact,
    formatNumber,
    formatSignedPct,
    packageHasVolume,
    packageHasCdn,
    channelHasHistory,
    inferEcosystem,
    packageIdentity,
    sanitizePackageRecord,
    trendColor,
  } from './lib/utils';

  type NavView = 'overview' | 'packages' | 'compare' | 'releases' | 'stats';

  const VALID_ECOSYSTEMS = new Set<Ecosystem>([
    'javascript',
    'ruby',
    'python',
    'rust',
    'php',
    'dotnet',
    'chocolatey',
    'powershell',
    'elixir',
    'linux',
    'packages',
    'docker',
    'vscode',
  ]);

  let packages = $state<PackageRecord[]>([]);
  let settings = $state<AppSettings>({
    theme: 'system',
    accentColor: 'blue',
    gitlabNamespace: 'your-username',
    gitlabRepo: 'omniver-analytics',
    autoSyncOnline: false,
    alertThresholdPct: 30,
    staleDaysThreshold: 180,
    sidebarCollapsed: false,
  });

  let loading = $state(true);
  let isOnline = $state(typeof navigator !== 'undefined' ? navigator.onLine : true);
  let activeView = $state<NavView>('overview');
  let statsTab = $state<'telemetry' | 'docs'>('telemetry');
  let activeEcosystem = $state<Ecosystem | 'all'>('all');
  let activeScope = $state<string>('all');
  let activeChannel = $state<RegistryChannel | 'all'>('all');
  let tableWindowDays = $state<7 | 30 | 90>(30);
  let searchQuery = $state('');

  let selectedPackageId = $state<string | null>(null);
  let missingPackageId = $state<string | null>(null);
  let showSampleWatchlist = $state(false);

  const sampleRows = [
    { name: 'example-ui', lastWeek: 1840, change: '+14%', release: 'v2.4.0' },
    { name: 'example-cli', lastWeek: 760, change: '−6%', release: 'v1.8.2' },
  ];
  let selectedPackageEdit = $state(false);
  let compareFocusId = $state<string | null>(null);
  let compareFocusIds = $state<string[] | null>(null);
  let addDefaultEcosystem = $state<Ecosystem>('javascript');
  let addDefaultTab = $state<'single' | 'discover' | 'manifest'>('single');
  let showAddModal = $state(false);
  let showCommandPalette = $state(false);
  let showSettingsPopover = $state(false);
  let writeTokenInput = $state(getServerWriteToken());
  let serverPaginated = $state(false);
  let serverTotalCount = $state(0);
  let loadingMoreFromServer = $state(false);
  let serverSyncStatus = $state<ServerSyncStatusInfo | null>(null);
  let serverSyncPollTimer: ReturnType<typeof setInterval> | null = null;
  let serverSearchTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    if (!serverPaginated || loading) return;
    const q = searchQuery.trim();
    const eco = activeEcosystem;
    const scope = activeScope;
    const ch = activeChannel;

    if (serverSearchTimer) clearTimeout(serverSearchTimer);
    serverSearchTimer = setTimeout(() => {
      void (async () => {
        const page = await queryServerPackagesPage({
          limit: 250,
          offset: 0,
          q: q || undefined,
          ecosystem: eco !== 'all' ? eco : undefined,
          scope: scope !== 'all' ? scope : undefined,
          channel: ch !== 'all' ? ch : undefined,
          summary: true,
        });
        if (page) {
          packages = page.items;
          serverTotalCount = page.total;
        }
      })();
    }, 250);
  });
  let settingsPopoverRef = $state<HTMLDivElement | null>(null);
  let dismissAlerts = $state(false);
  let sidebarOpen = $state(false);
  let syncingId = $state<string | null>(null);
  let importingManifest = false;
  let syncingAll = $state(false);
  let storageKb = $state(0);
  let storageBackend = $state<StorageBackendInfo>(getActiveStorageBackend());
  let storageBreakdown = $state<StorageBreakdown>({
    usedKb: 0,
    hotKb: 0,
    coldKb: 0,
    packageCount: 0,
    archivedDailyRows: 0,
    archivedMonthlyRows: 0,
  });
  let toastText = $state<string | null>(null);
  let collapsed = $derived(Boolean(settings.sidebarCollapsed));

  function showToast(msg: string) {
    toastText = msg;
    setTimeout(() => {
      if (toastText === msg) toastText = null;
    }, 3200);
  }

  function updateUrlHash(nextHash: string) {
    if (typeof window === 'undefined') return;
    try {
      const normalized = nextHash.startsWith('#') ? nextHash : `#${nextHash}`;
      if (window.location.hash !== normalized) {
        window.history.replaceState(null, '', normalized);
      }
    } catch {
      // Ignore sandboxed history errors
    }
  }

  function applyHashRoute(pkgList: PackageRecord[] = packages) {
    if (typeof window === 'undefined') return;
    const raw = window.location.hash.replace(/^#/, '');
    missingPackageId = null;
    if (!raw) return;

    if (raw.startsWith('pkg/')) {
      let targetId: string;
      try {
        targetId = decodeURIComponent(raw.slice(4));
      } catch {
        return;
      }
      const found = pkgList.find((p) => p.id === targetId || p.name === targetId);
      if (found) {
        selectedPackageId = found.id;
        selectedPackageEdit = false;
      } else {
        selectedPackageId = null;
        missingPackageId = targetId;
        if (storageBackend.mode === 'server') {
          void fetchPackageDetailFromServer(targetId).then((pkg) => {
            if (pkg && missingPackageId === targetId) {
              if (!packages.some((item) => item.id === pkg.id)) packages = [...packages, pkg];
              selectedPackageId = pkg.id;
              missingPackageId = null;
            }
          });
        }
      }
      return;
    }

    if (raw.startsWith('compare/')) {
      const eco = raw.slice(8) as Ecosystem;
      if (VALID_ECOSYSTEMS.has(eco)) activeEcosystem = eco;
      activeView = 'compare';
      return;
    }

    if (raw === 'gitlab' || raw === 'docs') {
      activeView = 'stats';
      statsTab = 'docs';
      return;
    }

    if (
      raw === 'overview' ||
      raw === 'packages' ||
      raw === 'compare' ||
      raw === 'releases' ||
      raw === 'stats'
    ) {
      activeView = raw;
      if (raw === 'stats') statsTab = 'telemetry';
    }
  }

  function openPackageDrawer(pkg: PackageRecord, edit = false) {
    missingPackageId = null;
    selectedPackageEdit = edit;
    selectedPackageId = pkg.id;
    updateUrlHash(`#pkg/${encodeURIComponent(pkg.id)}`);

    if (pkg.dailySeries.length <= 30 && isOnline) {
      void fetchPackageDetailFromServer(pkg.id).then((full) => {
        if (full) {
          packages = packages.map((p) => (p.id === full.id ? full : p));
        }
      });
    }
  }

  function closePackageDrawer() {
    selectedPackageId = null;
    selectedPackageEdit = false;
    updateUrlHash(`#${activeView}`);
  }

  function switchView(next: NavView | 'docs', eco?: Ecosystem) {
    missingPackageId = null;
    if (next === 'docs') {
      activeView = 'stats';
      statsTab = 'docs';
      sidebarOpen = false;
      showSettingsPopover = false;
      updateUrlHash('#docs');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    activeView = next;
    if (next === 'stats') {
      statsTab = 'telemetry';
    }
    if (eco) activeEcosystem = eco;
    if (next !== 'compare') {
      compareFocusId = null;
      compareFocusIds = null;
    }
    sidebarOpen = false;
    showSettingsPopover = false;
    updateUrlHash(next === 'compare' && eco ? `#compare/${eco}` : `#${next}`);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function refreshStorageStats() {
    const info = await estimateStorageBreakdown();
    storageBreakdown = info;
    storageKb = info.usedKb;
    storageBackend = getActiveStorageBackend();
  }

  onMount(() => {
    if (import.meta.env.PROD) {
      registerSW({ immediate: true });
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const r of regs) r.unregister();
      });
    }
    const stopScrollTracker = setupGlobalScrollVisibility();

    const onOnline = async () => {
      isOnline = true;
      storageBackend = await probeServerStorage(true);
      showToast('Back online — live registry sync available');
    };
    const onOffline = () => {
      isOnline = false;
      showToast('Offline mode — serving from local IndexedDB');
    };
    const onHashChange = () => applyHashRoute();
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        showCommandPalette = !showCommandPalette;
      } else if (e.key === 'Escape' && showSettingsPopover) {
        showSettingsPopover = false;
      }
    };
    const onDocPointerDown = (e: MouseEvent) => {
      if (
        showSettingsPopover &&
        settingsPopoverRef &&
        !settingsPopoverRef.contains(e.target as Node)
      ) {
        showSettingsPopover = false;
      }
    };

    const colorSchemeMq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onColorSchemeChange = () => {
      if (settings.theme === 'system') {
        applyThemeAndAccent('system', settings.accentColor ?? 'blue');
      }
    };
    colorSchemeMq?.addEventListener?.('change', onColorSchemeChange);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onDocPointerDown);

    (async () => {
      const [loadedPkgs, loadedSettings] = await Promise.all([
        loadPackagesFromStorage(),
        loadSettings(),
      ]);
      packages = loadedPkgs;
      settings = loadedSettings;
      storageBackend = getActiveStorageBackend();
      const pageMeta = getServerPaginationMeta();
      serverPaginated = pageMeta.paginated;
      serverTotalCount = pageMeta.totalCount;
      applyThemeAndAccent(loadedSettings.theme, loadedSettings.accentColor ?? 'blue');
      applyHashRoute(loadedPkgs);
      loading = false;
      await refreshStorageStats();
      if (storageBackend.mode === 'server') {
        void pollServerSyncOnce();
      }

      // Backfill CDN / JSR stats, multi-month history, or stale packages when autoSyncOnline is enabled
      if (isOnline && loadedPkgs.length > 0) {
        const autoSyncHours =
          loadedSettings.autoSyncIntervalHours && loadedSettings.autoSyncIntervalHours > 0
            ? loadedSettings.autoSyncIntervalHours
            : 12;
        const staleCutoffMs = autoSyncHours * 3600 * 1000;
        const needsSync = new Set<string>();
        let staleTriggered = 0;

        for (const p of loadedPkgs) {
          if (loadedSettings.autoSyncOnline) {
            const lastMs = p.lastSyncedAt ? new Date(p.lastSyncedAt).getTime() : 0;
            if (!lastMs || Date.now() - lastMs > staleCutoffMs) {
              needsSync.add(p.id);
              staleTriggered += 1;
              continue;
            }
          }
          if (inferEcosystem(p) !== 'javascript' || !p.channels.jsdelivr || p.syncSource === 'manual') continue;
          const jsdStatus = p.syncStatus?.jsdelivr;
          const stats = computePackageStats(p, 30);
          if (
            !jsdStatus ||
            jsdStatus === 'Unavailable' ||
            (p.syncSource === 'snapshot' && p.dailySeries.length <= 65) ||
            (stats.cdnHits30d === 0 && !jsdStatus.includes('0 hits'))
          ) {
            needsSync.add(p.id);
          }
        }

        if (needsSync.size > 0) {
          try {
            const targets = loadedPkgs.filter((p) => needsSync.has(p.id));
            const syncedList = await syncPackagesWithPool(targets, 4);
            const byId = new Map(syncedList.map((r) => [r.id, r]));
            packages = packages.map((p) => byId.get(p.id) ?? p);
            await upsertPackagesBatchInStorage(syncedList);
            await refreshStorageStats();
            if (staleTriggered > 0) {
              showToast(`Auto-synced ${staleTriggered} stale package${staleTriggered === 1 ? '' : 's'}`);
            }
          } catch {
            // Keep cached packages intact on transient errors
          }
        }
      }
    })();

    return () => {
      stopScrollTracker();
      colorSchemeMq?.removeEventListener?.('change', onColorSchemeChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onDocPointerDown);
      if (serverSyncPollTimer) {
        clearInterval(serverSyncPollTimer);
        serverSyncPollTimer = null;
      }
    };
  });

  const ecosystemCounts = $derived.by(() => {
    const counts = new Map<Ecosystem, number>();
    for (const pkg of packages) {
      const eco = inferEcosystem(pkg);
      counts.set(eco, (counts.get(eco) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  });

  const scopes = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const pkg of packages) {
      for (const scope of new Set([pkg.scope, ...(pkg.usedIn ?? []).map((usage) => usage.repoName)])) {
        counts.set(scope, (counts.get(scope) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  });

  const filteredPackages = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (activeEcosystem !== 'all' && inferEcosystem(pkg) !== activeEcosystem) return false;
      if (activeScope !== 'all' && pkg.scope !== activeScope && !pkg.usedIn?.some((usage) => usage.repoName === activeScope)) return false;
      if (activeChannel !== 'all' && !pkg.channels[activeChannel]) return false;
      if (
        q &&
        !pkg.name.toLowerCase().includes(q) &&
        !pkg.scope.toLowerCase().includes(q) &&
        !(pkg.description ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  });

  const selectedPackage = $derived(
    selectedPackageId ? packages.find((p) => p.id === selectedPackageId) ?? null : null
  );

  const aggregatedSeries = $derived.by(() => {
    const byDate = new Map<string, DailyMetricPoint>();
    for (const pkg of filteredPackages) {
      for (const pt of pkg.dailySeries) {
        const cur = byDate.get(pt.date) ?? {
          date: pt.date,
          npm: 0,
          jsr: 0,
          jsdelivr: 0,
          umd: 0,
          rubygems: 0,
          pypi: 0,
          cargo: 0,
          composer: 0,
          nuget: 0,
          choco: 0,
          psgallery: 0,
        };
        cur.npm += pt.npm || 0;
        cur.jsr += pt.jsr || 0;
        cur.jsdelivr += pt.jsdelivr || 0;
        cur.umd += pt.umd || 0;
        cur.rubygems = (cur.rubygems ?? 0) + (pt.rubygems || 0);
        cur.pypi = (cur.pypi ?? 0) + (pt.pypi || 0);
        cur.cargo = (cur.cargo ?? 0) + (pt.cargo || 0);
        cur.composer = (cur.composer ?? 0) + (pt.composer || 0);
        cur.nuget = (cur.nuget ?? 0) + (pt.nuget || 0);
        cur.choco = (cur.choco ?? 0) + (pt.choco || 0);
        cur.psgallery = (cur.psgallery ?? 0) + (pt.psgallery || 0);
        byDate.set(pt.date, cur);
      }
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  });

  const kpis = $derived.by(() => {
    let totalWindow = 0;
    let prevWindow = 0;
    let cdnHitsWindow = 0;
    let lifetimeTotal = 0;
    let npmWindow = 0;
    let jsrWindow = 0;
    let rubygemsWindow = 0;
    let pypiWindow = 0;
    let cargoWindow = 0;
    let composerWindow = 0;
    let nugetWindow = 0;
    let chocoWindow = 0;
    let psgalleryWindow = 0;
    let releasesWindow = 0;
    let pinnedCount = 0;

    const cutoff = new Date(Date.now() - tableWindowDays * 86400000).toISOString().slice(0, 10);

    for (const pkg of filteredPackages) {
      if (pkg.pinned) pinnedCount += 1;
      lifetimeTotal += pkg.lifetimeDownloads ?? 0;
      const s = computePackageStats(pkg, tableWindowDays);
      totalWindow += s.total30d;
      prevWindow += s.prev30d;
      cdnHitsWindow += s.cdnHits30d;
      npmWindow += s.npm30d;
      jsrWindow += s.jsr30d;
      rubygemsWindow += s.rubygems30d;
      pypiWindow += s.pypi30d;
      cargoWindow += s.cargo30d;
      composerWindow += s.composer30d;
      nugetWindow += s.nuget30d;
      chocoWindow += s.choco30d;
      psgalleryWindow += s.psgallery30d;
      for (const rel of pkg.releases) {
        if (rel.date >= cutoff) releasesWindow += 1;
      }
    }

    const trendPct = prevWindow > 0 ? ((totalWindow - prevWindow) / prevWindow) * 100 : 0;

    const topRegistries = [
      { label: 'npm', val: npmWindow },
      { label: 'Cargo', val: cargoWindow },
      { label: 'PyPI', val: pypiWindow },
      { label: 'Gem', val: rubygemsWindow },
      { label: 'Composer', val: composerWindow },
      { label: 'NuGet', val: nugetWindow },
      { label: 'Choco', val: chocoWindow },
      { label: 'PSGal', val: psgalleryWindow },
      { label: 'JSR', val: jsrWindow },
    ]
      .filter((r) => r.val > 0)
      .sort((a, b) => b.val - a.val)
      .slice(0, 3)
      .map((r) => `${r.label} ${formatCompact(r.val)}`)
      .join(' · ');

    return {
      totalWindow,
      cdnHitsWindow,
      lifetimeTotal,
      topRegistries: topRegistries || 'No daily breakdown yet',
      trendPct,
      releasesWindow,
      pinnedCount,
      packageCount: filteredPackages.length,
    };
  });

  const pulseAlerts = $derived.by(() => {
    const threshold = settings.alertThresholdPct ?? 30;
    const staleDays = settings.staleDaysThreshold ?? 180;
    const alerts: Array<{
      id: string;
      pkg: PackageRecord;
      severity: 'critical' | 'warn' | 'info';
      message: string;
    }> = [];

    for (const pkg of filteredPackages) {
      const advCount = pkg.advisories?.length ?? 0;
      if (advCount > 0) {
        alerts.push({
          id: `${pkg.id}-cve`,
          pkg,
          severity: 'critical',
          message: `${advCount} security advisor${advCount === 1 ? 'y' : 'ies'}`,
        });
        continue;
      }
      if (pkg.deprecated || pkg.repoHealth?.archived) {
        alerts.push({
          id: `${pkg.id}-depr`,
          pkg,
          severity: 'critical',
          message: pkg.deprecated ? 'Deprecated package' : 'Archived repository',
        });
        continue;
      }
      const s = computePackageStats(pkg, tableWindowDays);
      if (s.total30d > 0 && Math.abs(s.trendPct) >= threshold) {
        alerts.push({
          id: `${pkg.id}-trend`,
          pkg,
          severity: s.trendPct > 0 ? 'info' : 'warn',
          message: `${formatSignedPct(s.trendPct)} volume shift (${tableWindowDays}d)`,
        });
        continue;
      }
      const health = computePackageHealth(pkg, staleDays);
      if (health.daysSinceLastRelease !== null && health.daysSinceLastRelease > staleDays) {
        alerts.push({
          id: `${pkg.id}-stale`,
          pkg,
          severity: 'warn',
          message: `No release in ${health.daysSinceLastRelease}d`,
        });
      }
    }
    return alerts;
  });

  const recentReleases = $derived.by(() => {
    const rows: Array<{
      pkg: PackageRecord;
      id: string;
      version: string;
      date: string;
      channel: RegistryChannel;
    }> = [];
    for (const pkg of filteredPackages) {
      for (const rel of pkg.releases) {
        if (activeChannel !== 'all' && rel.channel !== activeChannel) continue;
        rows.push({
          pkg,
          id: rel.id,
          version: rel.version,
          date: rel.date,
          channel: rel.channel,
        });
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  });

  const isDark = $derived(isDarkTheme(settings.theme));

  async function toggleTheme() {
    const nextTheme = isDark ? 'light' : (settings.lastDarkTheme ?? 'dark');
    const lastDarkTheme = isDark && settings.theme !== 'system' && settings.theme !== 'light'
      ? settings.theme
      : settings.lastDarkTheme;
    settings = { ...settings, theme: nextTheme, lastDarkTheme };
    applyThemeAndAccent(nextTheme, settings.accentColor ?? 'blue');
    await saveSettings(settings);
  }

  async function setAccentColor(color: AccentColor) {
    settings = { ...settings, accentColor: color };
    applyThemeAndAccent(settings.theme, color);
    await saveSettings(settings);
  }

  async function handleUpdateSettings(next: AppSettings) {
    const lastDarkTheme =
      next.theme !== 'system' && next.theme !== 'light'
        ? next.theme
        : (next.lastDarkTheme ?? settings.lastDarkTheme);
    settings = { ...next, lastDarkTheme };
    applyThemeAndAccent(settings.theme, settings.accentColor ?? 'blue');
    await saveSettings(settings);
  }

  function reportBulkSync(records: PackageRecord[]) {
    const partial = records.filter((record) => Object.keys(record.syncErrors ?? {}).length > 0).length;
    showToast(partial
      ? `Sync finished · ${partial} of ${records.length} packages have unavailable sources`
      : `Synced ${records.length} packages`);
  }

  async function handleSyncOne(pkg: PackageRecord) {
    if (!isOnline) {
      showToast('Offline — live sync requires network connection');
      return;
    }
    if (syncingId || syncingAll) return;
    syncingId = pkg.id;
    try {
      const updated = await syncPackageLive(pkg);
      packages = packages.map((p) => (p.id === updated.id ? updated : p));
      await upsertPackageInStorage(updated);
      await refreshStorageStats();
      const partial = Object.keys(updated.syncErrors ?? {}).length > 0;
      showToast(updated.lastSyncedAt !== pkg.lastSyncedAt
        ? `${updated.name}: ${partial ? 'some sources unavailable' : 'sync complete'}`
        : `${updated.name}: no new registry data received`);
    } catch {
      showToast(`Could not sync ${pkg.name}. Try again.`);
    } finally {
      syncingId = null;
    }
  }

  async function handleSyncAll() {
    if (!isOnline) {
      showToast('Offline — live sync requires network connection');
      return;
    }
    if (syncingAll || syncingId || filteredPackages.length === 0) return;
    syncingAll = true;
    try {
      const targets = [...filteredPackages];
      const syncedList = await syncPackagesWithPool(targets, 4);
      const byId = new Map(syncedList.map((r) => [r.id, r]));
      packages = packages.map((p) => byId.get(p.id) ?? p);
      await upsertPackagesBatchInStorage(syncedList);
      await refreshStorageStats();
      reportBulkSync(syncedList);
    } catch {
      showToast('Sync interrupted. Try again.');
    } finally {
      syncingAll = false;
    }
  }

  async function handleAddPackage(pkg: PackageRecord, shouldSync: boolean) {
    showAddModal = false;
    const cleanPkg = sanitizePackageRecord(pkg);
    packages = [cleanPkg, ...packages];
    await upsertPackageInStorage(cleanPkg);
    await refreshStorageStats();
    openPackageDrawer(cleanPkg, false);

    if (shouldSync && isOnline) {
      await handleSyncOne(cleanPkg);
    } else {
      showToast(`Saved ${cleanPkg.name} to ${storageBackend.label}`);
    }
  }

  async function handleBatchAddPackages(incoming: PackageRecord[], shouldSync: boolean) {
    showAddModal = false;
    if (incoming.length === 0) return;

    const cleanIncoming = incoming.map((p) => sanitizePackageRecord(p));
    packages = [...cleanIncoming, ...packages];
    await upsertPackagesBatchInStorage(cleanIncoming);
    await refreshStorageStats();

    if (shouldSync && isOnline) {
      syncingAll = true;
      try {
        const synced = await syncPackagesWithPool(cleanIncoming, 4);
        const byId = new Map(synced.map((r) => [r.id, r]));
        packages = packages.map((p) => byId.get(p.id) ?? p);
        await upsertPackagesBatchInStorage(synced);
        await refreshStorageStats();
        reportBulkSync(synced);
      } catch {
        showToast('Packages saved. Sync was interrupted.');
      } finally {
        syncingAll = false;
      }
    } else {
      showToast(`Imported ${cleanIncoming.length} packages to ${storageBackend.label}`);
    }
  }

  async function handleImportManifest(incoming: PackageRecord[], shouldSync: boolean) {
    if (importingManifest) return;
    importingManifest = true;
    showAddModal = false;
    try {
      const candidates = [...packages];
      if (storageBackend.mode === 'server') {
        const names = [...new Set(incoming.map((pkg) => pkg.name))];
        for (let i = 0; i < names.length; i += 100) {
          const chunk = names.slice(i, i + 100);
          let offset = 0;
          let total = 0;
          do {
            const page = await queryServerPackagesPage({ names: chunk, limit: 500, offset });
            if (!page) throw new Error('Could not look up existing packages');
            candidates.push(...page.items);
            total = page.total;
            if (!page.items.length) break;
            offset += page.items.length;
          } while (offset < total);
        }
      }

      const byIdentity = new Map(candidates.map((pkg) => [packageIdentity(pkg), pkg]));
      const updates = incoming.map((record) => {
        const existing = byIdentity.get(packageIdentity(record));
        if (!existing) return sanitizePackageRecord(record);
        const [usage] = record.usedIn ?? [];
        if (!usage) return existing;
        const usedIn = (existing.usedIn ?? []).filter((item) =>
          item.repoName !== usage.repoName || item.file !== usage.file
        );
        return { ...existing, usedIn: [...usedIn, usage] };
      });
      await upsertPackagesBatchInStorage(updates, { requireServerWrite: storageBackend.mode === 'server' });
      const updatedIds = new Set(updates.map((pkg) => pkg.id));
      packages = [...updates, ...packages.filter((pkg) => !updatedIds.has(pkg.id))];
      await refreshStorageStats();
      showToast(`Saved ${updates.length} project dependencies`);
      if (shouldSync) await handleBulkSync([...updatedIds]);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Manifest import failed');
    } finally {
      importingManifest = false;
    }
  }

  async function handleUpdatePackage(updated: PackageRecord) {
    const cleanUpdated = sanitizePackageRecord(updated);
    packages = packages.map((p) => (p.id === cleanUpdated.id ? cleanUpdated : p));
    await upsertPackageInStorage(cleanUpdated);
    await refreshStorageStats();
    showToast(`Saved changes for ${cleanUpdated.name}`);
  }

  async function handleArchiveUpdated(updated: PackageRecord) {
    const cleanUpdated = sanitizePackageRecord(updated);
    packages = packages.map((p) => (p.id === cleanUpdated.id ? cleanUpdated : p));
    await upsertPackageInStorage(cleanUpdated);
    await refreshStorageStats();
  }

  async function handleTogglePin(pkg: PackageRecord) {
    const nextPinned = !pkg.pinned;
    const updated = { ...pkg, pinned: nextPinned };
    packages = packages.map((p) => (p.id === pkg.id ? updated : p));
    await upsertPackageInStorage(updated);
    showToast(nextPinned ? `Pinned ${pkg.name}` : `Unpinned ${pkg.name}`);
  }

  async function handleBulkSync(ids: string[]) {
    if (!isOnline) {
      showToast('Offline — live sync requires network connection');
      return;
    }
    if (syncingAll || syncingId || ids.length === 0) return;
    syncingAll = true;
    try {
      const targetSet = new Set(ids);
      const targets = packages.filter((p) => targetSet.has(p.id));
      const syncedList = await syncPackagesWithPool(targets, 4);
      const byId = new Map(syncedList.map((r) => [r.id, r]));
      packages = packages.map((p) => byId.get(p.id) ?? p);
      await upsertPackagesBatchInStorage(syncedList);
      await refreshStorageStats();
      reportBulkSync(syncedList);
    } catch {
      showToast('Sync interrupted. Try again.');
    } finally {
      syncingAll = false;
    }
  }

  async function pollServerSyncOnce() {
    const status = await getServerBackgroundSyncStatus();
    if (!status) return;
    const wasRunning = serverSyncStatus?.running ?? false;
    serverSyncStatus = status;
    if (status.running && !serverSyncPollTimer) {
      serverSyncPollTimer = setInterval(() => {
        void pollServerSyncOnce();
      }, 2000);
    } else if (!status.running && serverSyncPollTimer) {
      clearInterval(serverSyncPollTimer);
      serverSyncPollTimer = null;
      if (wasRunning) {
        await refreshStorageStats();
        showToast(
          status.cancelled
            ? `Server sync cancelled (${status.completed}/${status.total})`
            : `Server sync finished (${status.completed} synced, ${status.failed} failed)`
        );
      }
    }
  }

  async function handleStartServerSync() {
    if (!isOnline || storageBackend.mode !== 'server') return;
    const status = await startServerBackgroundSync({ concurrency: 3, delayMs: 150 });
    if (!status) {
      showToast('Failed to start server sync (check write token if enabled)');
      return;
    }
    serverSyncStatus = status;
    if (status.running && !serverSyncPollTimer) {
      serverSyncPollTimer = setInterval(() => {
        void pollServerSyncOnce();
      }, 2000);
    }
    showToast(`Started background server sync (${status.total} packages)`);
  }

  async function handleCancelServerSync() {
    const status = await cancelServerBackgroundSync();
    if (status) {
      serverSyncStatus = status;
    }
  }

  async function loadNextServerPage() {
    if (loadingMoreFromServer || !serverPaginated) return;
    loadingMoreFromServer = true;
    try {
      const page = await queryServerPackagesPage({
        limit: 250,
        offset: packages.length,
        q: searchQuery.trim() || undefined,
        ecosystem: activeEcosystem !== 'all' ? activeEcosystem : undefined,
        scope: activeScope !== 'all' ? activeScope : undefined,
        channel: activeChannel !== 'all' ? activeChannel : undefined,
        summary: true,
      });
      if (page && page.items.length > 0) {
        const seen = new Set(packages.map((p) => p.id));
        const nextItems = page.items.filter((p) => !seen.has(p.id));
        packages = [...packages, ...nextItems];
        serverTotalCount = page.total;
      }
    } finally {
      loadingMoreFromServer = false;
    }
  }

  async function handleBulkDelete(ids: string[]) {
    if (ids.length === 0) return;
    const dropSet = new Set(ids);
    packages = packages.filter((p) => !dropSet.has(p.id));
    if (selectedPackageId && dropSet.has(selectedPackageId)) {
      closePackageDrawer();
    }
    await saveAllPackagesToStorage(packages);
    await purgePackagesArchive(ids);
    await refreshStorageStats();
    showToast(`Removed ${ids.length} selected package${ids.length === 1 ? '' : 's'}`);
  }

  async function handleBulkScope(ids: string[], scope: string) {
    const clean = scope.trim();
    if (!clean || ids.length === 0) return;
    const targetSet = new Set(ids);
    packages = packages.map((p) => (targetSet.has(p.id) ? { ...p, scope: clean } : p));
    await saveAllPackagesToStorage(packages);
    await refreshStorageStats();
    showToast(`Assigned scope "${clean}" to ${ids.length} package${ids.length === 1 ? '' : 's'}`);
  }

  function handleBulkCompare(pkgs: PackageRecord[]) {
    if (pkgs.length < 2) return;
    const targetEco = inferEcosystem(pkgs[0]);
    const sameEcoIds = pkgs.filter((p) => inferEcosystem(p) === targetEco).map((p) => p.id);
    if (sameEcoIds.length < 2) {
      showToast(`Select at least 2 ${ecosystemLabel(targetEco)} packages to compare`);
      return;
    }
    compareFocusIds = sameEcoIds;
    compareFocusId = null;
    closePackageDrawer();
    switchView('compare', targetEco);
  }

  async function handleDeletePackage(id: string) {
    packages = packages.filter((p) => p.id !== id);
    if (selectedPackageId === id) closePackageDrawer();
    await deletePackageFromStorage(id);
    await refreshStorageStats();
    showToast('Package removed from local store');
  }

  async function handleImportPackages(incoming: PackageRecord[], archiveDaily?: HistoryDailyRow[]) {
    const byId = new Map<string, PackageRecord>();
    for (const p of packages) byId.set(p.id, p);
    for (const p of incoming) {
      if (p && p.id && p.name) byId.set(p.id, sanitizePackageRecord(p));
    }
    const imported = incoming.filter((pkg) => pkg && pkg.id && pkg.name).map(sanitizePackageRecord);
    await upsertPackagesBatchInStorage(imported, { requireServerWrite: storageBackend.mode === 'server' });
    packages = Array.from(byId.values());
    applyHashRoute(packages);
    if (archiveDaily && archiveDaily.length > 0) {
      await importArchiveData(packages, archiveDaily);
    }
    await refreshStorageStats();
  }

  async function handleResetDefaultSnapshot() {
    try {
      const base = import.meta.env.BASE_URL || '/';
      const res = await fetch(`${base}snapshot.json`);
      if (res.ok) {
        const bundle = (await res.json()) as SnapshotBundle;
        if (Array.isArray(bundle.packages)) {
          const clean = bundle.packages.map((p) => sanitizePackageRecord(p));
          packages = clean;
          await clearAllArchiveStores();
          await saveAllPackagesToStorage(clean);
          await refreshStorageStats();
          showToast('Restored initial snapshot data');
        }
      }
    } catch {
      showToast('Unable to read static snapshot.json');
    }
  }

  function clearFilters() {
    activeEcosystem = 'all';
    activeScope = 'all';
    activeChannel = 'all';
    searchQuery = '';
  }

  function openAddModal(
    eco: Ecosystem = 'javascript',
    tab: 'single' | 'discover' | 'manifest' = 'single'
  ) {
    addDefaultEcosystem = eco;
    addDefaultTab = tab;
    showAddModal = true;
  }

  function handleComparePackage(pkg: PackageRecord) {
    compareFocusId = pkg.id;
    compareFocusIds = null;
    closePackageDrawer();
    switchView('compare', inferEcosystem(pkg));
  }

  async function toggleSidebarCollapsed() {
    const next = !settings.sidebarCollapsed;
    settings = { ...settings, sidebarCollapsed: next };
    await saveSettings(settings);
  }

  function ecosystemIcon(eco: Ecosystem) {
    switch (eco) {
      case 'javascript':
        return Braces;
      case 'ruby':
        return Gem;
      case 'python':
        return Terminal;
      case 'rust':
        return Cpu;
      case 'php':
        return Code2;
      case 'dotnet':
        return Boxes;
      case 'chocolatey':
        return Package;
      case 'powershell':
        return Download;
      case 'elixir':
        return Gem;
      case 'linux':
        return Terminal;
      case 'packages':
        return Layers;
      case 'docker':
        return Package;
      case 'vscode':
        return Code2;
    }
  }

  const navItems: Array<{ id: NavView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'packages', label: 'Packages', icon: Boxes },
    { id: 'compare', label: 'Compare', icon: GitCompareArrows },
    { id: 'releases', label: 'Releases', icon: Tag },
    { id: 'stats', label: 'App Stats', icon: Activity },
  ];

  const channelOptions: Array<{ id: RegistryChannel | 'all'; label: string }> = [
    { id: 'all', label: 'All Channels' },
    { id: 'npm', label: 'npm' },
    { id: 'jsr', label: 'JSR' },
    { id: 'jsdelivr', label: 'jsDelivr' },
    { id: 'umd', label: 'UMD / unpkg' },
    { id: 'rubygems', label: 'RubyGems' },
    { id: 'pypi', label: 'PyPI' },
    { id: 'cargo', label: 'Cargo (Rust)' },
    { id: 'composer', label: 'Composer (PHP)' },
    { id: 'nuget', label: 'NuGet (.NET)' },
    { id: 'choco', label: 'Chocolatey' },
    { id: 'psgallery', label: 'PSGallery' },
    { id: 'hex', label: 'Elixir (Hex)' },
    { id: 'flathub', label: 'Flathub' },
    { id: 'aur', label: 'Arch AUR' },
    { id: 'snap', label: 'Snapcraft' },
    { id: 'apt', label: 'Debian / APT' },
    { id: 'rpm', label: 'Fedora / RPM' },
    { id: 'github', label: 'GitHub Packages' },
    { id: 'gitlab', label: 'GitLab Packages' },
    { id: 'dockerhub', label: 'Docker Hub' },
    { id: 'vscode', label: 'VS Code Marketplace' },
    { id: 'openvsx', label: 'Open VSX' },
  ];
</script>

<div class="flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
  <!-- Top Bar (3-zone contract) -->
  <header class="z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur-xs sm:gap-4 sm:px-4 lg:gap-6 lg:px-6 dark:border-slate-800 dark:bg-slate-900/95">
    <!-- Zone 1: Brand Wordmark -->
    <div class="flex items-center gap-3 shrink-0">
      <button
        type="button"
        onclick={() => (sidebarOpen = !sidebarOpen)}
        aria-label="Toggle navigation sidebar"
        class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
      >
        {#if sidebarOpen}
          <X class="h-4 w-4" />
        {:else}
          <Menu class="h-4 w-4" />
        {/if}
      </button>
      <a
        href="#overview"
        onclick={(e) => {
          e.preventDefault();
          switchView('overview');
        }}
        class="inline-flex items-center gap-2 font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100"
      >
        <OmniverLogo size={26} />
        <span>Omniver</span>
      </a>
    </div>

    <!-- Zone 2: Clean single-line text nav links with icons -->
    <nav class="hidden md:flex items-center gap-6" aria-label="Primary">
      {#each navItems as item}
        {@const Icon = item.icon}
        <button
          type="button"
          onclick={() => switchView(item.id)}
          class="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {activeView === item.id
            ? 'text-slate-900 underline decoration-[var(--accent-600)] decoration-2 underline-offset-8 dark:text-white'
            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'}"
        >
          <Icon class="h-3.5 w-3.5" />
          {item.label}
        </button>
      {/each}
    </nav>

    <!-- Zone 3: Icon Actions + Gear Settings + Primary CTA -->
    <div class="relative flex items-center gap-1.5 shrink-0" bind:this={settingsPopoverRef}>
      <button
        type="button"
        onclick={handleSyncAll}
        disabled={!isOnline || syncingAll || Boolean(syncingId) || filteredPackages.length === 0}
        title={syncingAll ? 'Syncing...' : 'Sync All Live'}
        aria-label="Sync All Live"
        class="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
      >
        <RefreshCw class="h-3.5 w-3.5 {syncingAll ? 'animate-spin' : ''}" />
      </button>

      {#if storageBackend.mode === 'server'}
        <button
          type="button"
          onclick={serverSyncStatus?.running ? handleCancelServerSync : handleStartServerSync}
          disabled={!isOnline && !serverSyncStatus?.running}
          title={serverSyncStatus?.running
            ? `Server Queue: ${serverSyncStatus.completed}/${serverSyncStatus.total} (click to cancel)`
            : 'Run Server Queue Sync'}
          aria-label={serverSyncStatus?.running ? 'Cancel Server Queue Sync' : 'Run Server Queue Sync'}
          class="inline-flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer {serverSyncStatus?.running
            ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}"
        >
          <Server class="h-3.5 w-3.5 {serverSyncStatus?.running ? 'animate-pulse' : ''}" />
          {#if serverSyncStatus?.running}
            <span class="font-mono text-[10px] tabular-nums">{serverSyncStatus.completed}/{serverSyncStatus.total}</span>
          {/if}
        </button>
      {/if}

      <button
        type="button"
        onclick={() => switchView('docs')}
        title="Exports & Badges"
        aria-label="Exports and Badges"
        class="inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer {activeView === 'stats' && statsTab === 'docs'
          ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}"
      >
        <Download class="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        onclick={() => (showSettingsPopover = !showSettingsPopover)}
        title="Appearance & Preferences"
        aria-label="Appearance and preferences"
        aria-expanded={showSettingsPopover}
        class="inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer {showSettingsPopover
          ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'}"
      >
        <Settings class="h-4 w-4" />
      </button>

      <button
        type="button"
        onclick={() => openAddModal(activeEcosystem === 'all' ? 'javascript' : activeEcosystem, 'single')}
        aria-label="Track Package"
        class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-2.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-700)] whitespace-nowrap shrink-0 sm:px-3.5 cursor-pointer"
      >
        <Plus class="h-3.5 w-3.5" />
        <span class="sm:hidden">Track</span><span class="hidden sm:inline">Track Package</span>
      </button>

      {#if showSettingsPopover}
        <SettingsPopover
          {settings}
          {storageBackend}
          writeToken={writeTokenInput}
          onToggleTheme={toggleTheme}
          onSelectAccent={setAccentColor}
          onUpdateSettings={handleUpdateSettings}
          onSaveWriteToken={(token) => {
            writeTokenInput = token;
            setServerWriteToken(token);
            showToast(token.trim() ? 'Server write token saved' : 'Server write token cleared');
          }}
          onUpdateSchedule={(hrs) => {
            void updateServerSyncSchedule(hrs).then((ok) => {
              if (ok) showToast(hrs > 0 ? `Server cron set to every ${hrs}h` : 'Server cron disabled');
            });
          }}
          onTestWebhook={(url) => {
            if (!url) {
              showToast('Webhook URL cleared');
              return;
            }
            void testServerWebhookAlerts(url).then((res) => {
              if (res) showToast(`Webhook saved (${res.dispatched}/${res.evaluated} alerts sent)`);
              else showToast('Webhook saved');
            });
          }}
          onNavigate={(target) => switchView(target)}
        />
      {/if}
    </div>
  </header>

  <!-- Mobile Primary Nav Strip (<768px) -->
  <nav
    class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-1.5 md:hidden dark:border-slate-800 dark:bg-slate-900"
    aria-label="Mobile Primary"
  >
    {#each navItems as item}
      {@const Icon = item.icon}
      <button
        type="button"
        onclick={() => switchView(item.id)}
        class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer {activeView === item.id
          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}"
      >
        <Icon class="h-3.5 w-3.5" />
        {item.label}
      </button>
    {/each}
  </nav>

  <div class="flex min-h-0 flex-1 w-full">
    <!-- Sidebar Backdrop (Mobile) -->
    {#if sidebarOpen}
      <button
        type="button"
        transition:fade={{ duration: 160 }}
        aria-label="Close sidebar"
        onclick={() => (sidebarOpen = false)}
        class="fixed inset-0 top-14 z-20 bg-slate-950/40 lg:hidden"
      ></button>
    {/if}

    <!-- Left Workspace Sidebar (Collapsible to Icons-Only on Desktop) -->
    <aside
      class="fixed top-14 bottom-0 left-0 z-20 flex w-60 shrink-0 flex-col justify-between border-r border-slate-200 bg-white py-4 transition-[width,transform] duration-200 lg:static lg:h-full lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900 {collapsed
        ? 'lg:w-16 lg:px-2 px-4'
        : 'lg:w-60 px-4'} {sidebarOpen ? 'translate-x-0' : '-translate-x-full'}"
    >
      <div class="smooth-scroll space-y-4 overflow-y-auto {collapsed ? 'lg:pr-0 pr-1' : 'pr-1'}">
        <!-- Collapse Toggle + Quick Jump -->
        <div class="flex items-center {collapsed ? 'lg:flex-col lg:gap-2 gap-2' : 'gap-2'}">
          <button
            type="button"
            onclick={() => (showCommandPalette = true)}
            title="Quick jump (⌘K)"
            aria-label="Quick jump"
            class="flex items-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer {collapsed
              ? 'lg:h-9 lg:w-9 lg:justify-center lg:px-0 flex-1 justify-between px-2.5 py-1.5'
              : 'flex-1 justify-between px-2.5 py-1.5'}"
          >
            <span class="inline-flex items-center gap-1.5">
              <Search class="h-3.5 w-3.5 shrink-0" />
              <span class={collapsed ? 'lg:hidden' : ''}>Quick jump</span>
            </span>
            <kbd class="rounded border border-slate-200 bg-white px-1 py-0.5 font-mono text-[10px] text-slate-400 dark:border-slate-700 dark:bg-slate-900 {collapsed
              ? 'lg:hidden'
              : ''}">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onclick={toggleSidebarCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Minimize sidebar to icons'}
            aria-label={collapsed ? 'Expand sidebar' : 'Minimize sidebar to icons'}
            class="hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer shrink-0"
          >
            {#if collapsed}
              <PanelLeftOpen class="h-3.5 w-3.5" />
            {:else}
              <PanelLeftClose class="h-3.5 w-3.5" />
            {/if}
          </button>
        </div>

        <!-- Mobile Nav Links -->
        <div class="space-y-1 md:hidden">
          <div class="px-2 text-[11px] font-medium text-slate-400">Navigation</div>
          {#each navItems as item}
            <button
              type="button"
              onclick={() => switchView(item.id)}
              class="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer {activeView === item.id
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
            >
              {item.label}
            </button>
          {/each}
        </div>

        <!-- Ecosystem Filter -->
        <div>
          <div class="px-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 {collapsed
            ? 'lg:hidden'
            : ''}">
            Ecosystems
          </div>
          <div class="mt-2 space-y-1">
            <button
              type="button"
              onclick={() => (activeEcosystem = 'all')}
              title="All Ecosystems ({packages.length})"
              aria-label="All Ecosystems"
              class="flex w-full items-center rounded-md text-xs transition-colors cursor-pointer {collapsed
                ? 'lg:h-9 lg:justify-center lg:px-0 justify-between px-2.5 py-1.5'
                : 'justify-between px-2.5 py-1.5'} {activeEcosystem === 'all'
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
            >
              <span class="inline-flex items-center gap-2 min-w-0">
                <Layers class="h-3.5 w-3.5 shrink-0" />
                <span class={collapsed ? 'lg:hidden truncate' : 'truncate'}>All Ecosystems</span>
              </span>
              <span class="font-mono text-[11px] opacity-75 tabular-nums {collapsed ? 'lg:hidden' : ''}">{packages.length}</span>
            </button>

            {#each ecosystemCounts as [eco, count]}
              {@const EcoIcon = ecosystemIcon(eco)}
              <button
                type="button"
                onclick={() => (activeEcosystem = eco)}
                title="{ecosystemLabel(eco)} ({count})"
                aria-label="{ecosystemLabel(eco)}"
                class="flex w-full items-center rounded-md text-xs transition-colors cursor-pointer {collapsed
                  ? 'lg:h-9 lg:justify-center lg:px-0 justify-between px-2.5 py-1.5'
                  : 'justify-between px-2.5 py-1.5'} {activeEcosystem === eco
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
              >
                <span class="inline-flex items-center gap-2 min-w-0">
                  <EcoIcon class="h-3.5 w-3.5 shrink-0" />
                  <span class={collapsed ? 'lg:hidden truncate' : 'truncate'}>{ecosystemLabel(eco)}</span>
                </span>
                <span class="font-mono text-[11px] opacity-75 tabular-nums {collapsed ? 'lg:hidden' : ''}">{count}</span>
              </button>
            {/each}
          </div>
        </div>

        <!-- Scope Filter (expanded mode) -->
        <div class={collapsed ? 'lg:hidden' : ''}>
          <div class="px-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Scopes
          </div>
          <div class="mt-2 space-y-0.5">
            <button
              type="button"
              onclick={() => (activeScope = 'all')}
              class="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors cursor-pointer {activeScope === 'all'
                ? 'bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
            >
              <span>All Scopes</span>
              <span class="font-mono text-[11px] text-slate-400 tabular-nums">{packages.length}</span>
            </button>

            {#each scopes as [scopeName, count]}
              <button
                type="button"
                onclick={() => (activeScope = scopeName)}
                class="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors cursor-pointer {activeScope === scopeName
                  ? 'bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
              >
                <span class="truncate font-mono">{scopeName}</span>
                <span class="font-mono text-[11px] text-slate-400 tabular-nums">{count}</span>
              </button>
            {/each}
          </div>
        </div>

        <!-- Registry Filter (expanded mode) -->
        <div class={collapsed ? 'lg:hidden' : ''}>
          <div class="px-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Registries & CDNs
          </div>
          <div class="mt-2 space-y-0.5">
            {#each channelOptions as ch}
              <button
                type="button"
                onclick={() => (activeChannel = ch.id)}
                class="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors cursor-pointer {activeChannel === ch.id
                  ? 'bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'}"
              >
                <span>{ch.label}</span>
              </button>
            {/each}
          </div>
        </div>
      </div>

    </aside>

    <!-- Main Content Viewport (Dedicated Independent Scroll + Full-Width Responsive) -->
    <main class="smooth-scroll min-w-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-6 lg:px-6 2xl:px-8">
      <!-- Contextual Workspace Heading -->
      <div class="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {#if activeView === 'overview'}
              Library Telemetry Overview
            {:else if activeView === 'packages'}
              Tracked Packages
            {:else if activeView === 'compare'}
              Package Comparison
            {:else if activeView === 'releases'}
              Releases & Changelogs
            {:else if statsTab === 'docs'}
              Exports & Shield Badges
            {:else}
              App Stats & API Telemetry
            {/if}
          </h1>
          <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Ecosystem: <span class="font-mono text-slate-700 dark:text-slate-300">{activeEcosystem === 'all' ? 'all' : ecosystemLabel(activeEcosystem)}</span>
            <span aria-hidden="true"> · </span>
            Scope: <span class="font-mono text-slate-700 dark:text-slate-300">{activeScope}</span>
            <span aria-hidden="true"> · </span>
            Channel: <span class="font-mono text-slate-700 dark:text-slate-300">{activeChannel === 'all' ? 'all' : channelLabel(activeChannel)}</span>
            {#if activeEcosystem !== 'all' || activeScope !== 'all' || activeChannel !== 'all' || searchQuery}
              <span aria-hidden="true"> · </span>
              <button type="button" onclick={clearFilters} class="text-[var(--accent-text)] hover:underline cursor-pointer">
                Reset filter
              </button>
            {/if}
          </p>
        </div>
        {#if (activeView === 'packages' || activeView === 'compare' || activeView === 'releases') && packages.length > 0}
          <button type="button" onclick={() => switchView('docs')} class="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 cursor-pointer">
            <Download class="h-3.5 w-3.5" /> Exports &amp; Badges
          </button>
        {/if}
      </div>

      {#if missingPackageId}
        <section class="mb-5 rounded-lg border border-slate-200 bg-white p-4 text-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 class="font-semibold">Package data unavailable in this workspace</h2>
          <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">Open the link in the workspace that tracks it, or import the sender’s snapshot and reopen the link.</p>
          <button type="button" onclick={() => switchView('docs')} class="mt-3 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Open Exports &amp; Badges</button>
        </section>
      {/if}

      {#key activeView}
        <div in:fly={{ y: 8, duration: 210, easing: cubicOut }}>
          {#if activeView === 'overview' && loading}
            <p class="text-sm text-slate-500 dark:text-slate-400" role="status">Loading watchlist…</p>
          {:else if activeView === 'overview' && !packages.length && !serverPaginated}
            <section class="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
              <h2 class="text-2xl font-semibold tracking-tight">Start your package watchlist</h2>
              <p class="mt-2 max-w-xl text-sm text-slate-600 dark:text-slate-300">Track release activity and download trends for a package, or import the dependencies from a project.</p>
              <div class="mt-5 flex flex-wrap items-center gap-2">
                <button type="button" onclick={() => openAddModal('javascript', 'single')} class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-600)] px-3 py-2 text-xs font-medium text-white cursor-pointer">
                  <Plus class="h-4 w-4" /> Track a package
                </button>
                <button type="button" onclick={() => openAddModal('javascript', 'manifest')} class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer">
                  <FileUp class="h-4 w-4" /> Import manifest
                </button>
                <button type="button" aria-expanded={showSampleWatchlist} onclick={() => (showSampleWatchlist = !showSampleWatchlist)} class="px-3 py-2 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer">
                  {showSampleWatchlist ? 'Hide sample watchlist' : 'View sample watchlist'}
                </button>
              </div>
              {#if showSampleWatchlist}
                <div class="mt-5 overflow-x-auto rounded-md border border-slate-200 dark:border-slate-700">
                  <table class="w-full text-left text-xs">
                    <caption class="px-3 py-2 text-left text-slate-600 dark:text-slate-400">Sample watchlist · illustrative data</caption>
                    <thead class="bg-slate-50 dark:bg-slate-800"><tr><th class="p-3">Package</th><th class="p-3">7d downloads</th><th class="p-3">Weekly change</th><th class="p-3">Latest release</th></tr></thead>
                    <tbody class="divide-y divide-slate-200 dark:divide-slate-700">
                      {#each sampleRows as row (row.name)}
                        <tr><td class="p-3 font-mono">{row.name}</td><td class="p-3 tabular-nums">{formatNumber(row.lastWeek)}</td><td class="p-3">{row.change}</td><td class="p-3 font-mono">{row.release}</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </section>
          {:else if activeView === 'overview' && !filteredPackages.length}
            <section class="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 class="text-base font-semibold">No packages match your filters</h2>
              <button type="button" onclick={clearFilters} class="mt-2 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer">Clear filters</button>
            </section>
          {:else if activeView === 'overview'}
            {@const hasVolume = filteredPackages.some((pkg) => activeChannel === 'all'
              ? packageHasVolume(pkg, tableWindowDays)
              : channelHasHistory(pkg, activeChannel, tableWindowDays))}
            {@const hasCdn = filteredPackages.some((pkg) => packageHasCdn(pkg, tableWindowDays))}
            <div class="space-y-6">
              <!-- Pulse Alerts Banner -->
              {#if pulseAlerts.length > 0 && !dismissAlerts}
                <div class="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 dark:border-amber-900/60 dark:bg-amber-950/30">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
                      <span>Pulse Alerts ({pulseAlerts.length})</span>
                    </div>
                    <button
                      type="button"
                      onclick={() => (dismissAlerts = true)}
                      aria-label="Dismiss alerts"
                      class="text-[11px] text-amber-700 hover:underline dark:text-amber-300 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                  <div class="mt-2 flex flex-wrap gap-2">
                    {#each pulseAlerts.slice(0, 5) as item (item.id)}
                      <button
                        type="button"
                        onclick={() => openPackageDrawer(item.pkg, false)}
                        class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors cursor-pointer {item.severity === 'critical'
                          ? 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-300'
                          : item.severity === 'warn'
                            ? 'border-amber-200 bg-white text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:bg-slate-900 dark:text-amber-300'
                            : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-slate-900 dark:text-emerald-300'}"
                      >
                        {#if item.severity === 'critical'}
                          <ShieldAlert class="h-3 w-3 shrink-0" />
                        {/if}
                        <span class="font-mono font-medium">{item.pkg.name}</span>
                        <span class="text-slate-400">·</span>
                        <span>{item.message}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}

              <!-- 4-Column KPI Strip -->
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                <div use:inView={{ delay: 0 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div class="text-xs text-slate-500 dark:text-slate-400">Total Volume ({tableWindowDays}d)</div>
                  <div
                    use:animateStat={{ value: kpis.totalWindow, formatter: hasVolume ? formatCompact : () => '—' }}
                    class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100"
                    title={hasVolume ? formatNumber(kpis.totalWindow) : 'Daily history unavailable'}
                  >
                    {hasVolume ? formatCompact(kpis.totalWindow) : '—'}
                  </div>
                  <div
                    class="mt-1 font-mono text-[11px] font-semibold tabular-nums"
                    style="color: {trendColor(kpis.trendPct, isDark)}"
                  >
                    {hasVolume ? `${formatSignedPct(kpis.trendPct)} vs prior ${tableWindowDays}d` : 'Daily history unavailable'}
                  </div>
                </div>

                <div use:inView={{ delay: 45 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  {#if activeEcosystem === 'javascript' || (activeEcosystem === 'all' && kpis.cdnHitsWindow > 0)}
                    <div class="text-xs text-slate-500 dark:text-slate-400">CDN & Registry Split ({tableWindowDays}d)</div>
                    <div
                      use:animateStat={{ value: kpis.cdnHitsWindow, formatter: hasCdn ? formatCompact : () => '—' }}
                      class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100"
                      title={hasCdn ? formatNumber(kpis.cdnHitsWindow) : 'CDN history unavailable'}
                    >
                      {hasCdn ? formatCompact(kpis.cdnHitsWindow) : '—'}
                    </div>
                    <div class="mt-1 truncate font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {kpis.topRegistries}
                    </div>
                  {:else}
                    <div class="text-xs text-slate-500 dark:text-slate-400">Lifetime Downloads</div>
                    <div class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100" title={kpis.lifetimeTotal > 0 ? formatNumber(kpis.lifetimeTotal) : undefined}>
                      {kpis.lifetimeTotal > 0 ? formatCompact(kpis.lifetimeTotal) : '—'}
                    </div>
                    <div class="mt-1 truncate font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      CDN stats N/A for {activeEcosystem === 'all' ? 'selected packages' : ecosystemLabel(activeEcosystem)}
                    </div>
                  {/if}
                </div>

                <div use:inView={{ delay: 90 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div class="text-xs text-slate-500 dark:text-slate-400">Tracked Libraries</div>
                  <div
                    use:animateStat={{ value: kpis.packageCount }}
                    class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100"
                  >
                    {kpis.packageCount}
                  </div>
                  <div class="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{scopes.length} {scopes.length === 1 ? 'scope' : 'scopes'}</span>
                    {#if kpis.pinnedCount > 0}
                      <span>·</span>
                      <span class="inline-flex items-center gap-0.5 text-[var(--accent-text)]">
                        <Pin class="h-2.5 w-2.5" /> {kpis.pinnedCount} pinned
                      </span>
                    {/if}
                  </div>
                </div>

                <div use:inView={{ delay: 135 }} class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div class="text-xs text-slate-500 dark:text-slate-400">Releases ({tableWindowDays}d)</div>
                  <div
                    use:animateStat={{ value: kpis.releasesWindow }}
                    class="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100"
                  >
                    {kpis.releasesWindow}
                  </div>
                  <div class="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Synced & manual entries
                  </div>
                </div>
              </div>

              <!-- Primary Visual Anchor: Multi-Channel Daily Trend Chart -->
              <div use:inView={{ delay: 60 }}>
                {#await import('./components/TrendChart.svelte') then { default: TrendChart }}
                  <TrendChart
                    series={aggregatedSeries}
                    ecosystem={activeEcosystem}
                    {activeChannel}
                    dark={isDark}
                    title={activeEcosystem !== 'all' && !ecosystemSupportsCdn(activeEcosystem)
                      ? 'Registry Downloads Trend'
                      : 'Downloads & CDN Hits Trend'}
                    subtitle={activeEcosystem !== 'all' && !ecosystemSupportsCdn(activeEcosystem)
                      ? `Combined daily telemetry for ${ecosystemLabel(activeEcosystem)}`
                      : 'Combined daily telemetry across selected scope and registries'}
                    onLoadArchiveSeries={(d) => loadAggregatedDailySeries(filteredPackages, d)}
                  />
                {/await}
              </div>

              <!-- Secondary Telemetry Anchor: Month-on-Month Volume Chart -->
              <div use:inView={{ delay: 80 }}>
                {#await import('./components/MonthlyChart.svelte') then { default: MonthlyChart }}
                  <MonthlyChart
                    series={aggregatedSeries}
                    ecosystem={activeEcosystem}
                    {activeChannel}
                    dark={isDark}
                    onLoadArchiveMonthly={(m) => loadAggregatedMonthlySource(filteredPackages, m)}
                  />
                {/await}
              </div>

              <!-- High-Density Package Table -->
              <PackageTable
                packages={filteredPackages}
                {loading}
                {syncingId}
                dark={isDark}
                windowDays={tableWindowDays}
                {searchQuery}
                {activeChannel}
                onWindowDaysChange={(d) => (tableWindowDays = d)}
                onSearchChange={(v) => (searchQuery = v)}
                onSelectPackage={(pkg) => openPackageDrawer(pkg, false)}
                onEditPackage={(pkg) => openPackageDrawer(pkg, true)}
                onSyncPackage={handleSyncOne}
                onTogglePin={handleTogglePin}
                onBulkSync={handleBulkSync}
                onBulkDelete={handleBulkDelete}
                onBulkScope={handleBulkScope}
                onBulkCompare={handleBulkCompare}
                onOpenAddModal={() =>
                  openAddModal(activeEcosystem === 'all' ? 'javascript' : activeEcosystem, 'single')}
                onClearFilters={clearFilters}
              />

              {#if serverPaginated && packages.length < serverTotalCount}
                <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <span class="text-slate-600 dark:text-slate-400">
                    Loaded <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">{packages.length.toLocaleString()}</span> of <span class="font-mono font-semibold text-slate-900 dark:text-slate-100">{serverTotalCount.toLocaleString()}</span> server packages
                  </span>
                  <button
                    type="button"
                    onclick={loadNextServerPage}
                    disabled={loadingMoreFromServer}
                    class="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {loadingMoreFromServer ? 'Loading...' : 'Load next 250'}
                  </button>
                </div>
              {/if}

              <!-- Compact Recent Releases Strip -->
              <section use:inView={{ delay: 60 }} class="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div class="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                  <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Releases</h2>
                  <button
                    type="button"
                    onclick={() => switchView('releases')}
                    class="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    View all releases
                  </button>
                </div>
                {#if recentReleases.length === 0}
                  <div class="px-5 py-6 text-xs text-slate-500 dark:text-slate-400">
                    No releases logged in the current selection.
                  </div>
                {:else}
                  <div class="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {#each recentReleases as item (item.id)}
                      <button
                        type="button"
                        onclick={() => openPackageDrawer(item.pkg, false)}
                        class="flex w-full items-center justify-between gap-4 px-5 py-2.5 text-left text-xs transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <div class="flex min-w-0 items-baseline gap-2">
                          <span class="truncate font-mono font-medium text-slate-900 dark:text-slate-100">{item.pkg.name}</span>
                          <span class="font-mono text-[var(--accent-text)]">v{item.version}</span>
                          <span class="text-slate-400">·</span>
                          <span class="text-slate-500 dark:text-slate-400">{channelLabel(item.channel)}</span>
                        </div>
                        <span class="font-mono text-[11px] text-slate-400 tabular-nums shrink-0 dark:text-slate-500">
                          {item.date}
                        </span>
                      </button>
                    {/each}
                  </div>
                {/if}
              </section>
            </div>
          {:else if activeView === 'packages'}
            <PackageTable
              packages={filteredPackages}
              {loading}
              {syncingId}
              dark={isDark}
              windowDays={tableWindowDays}
              {searchQuery}
              {activeChannel}
              onWindowDaysChange={(d) => (tableWindowDays = d)}
              onSearchChange={(v) => (searchQuery = v)}
              onSelectPackage={(pkg) => openPackageDrawer(pkg, false)}
              onEditPackage={(pkg) => openPackageDrawer(pkg, true)}
              onSyncPackage={handleSyncOne}
              onTogglePin={handleTogglePin}
              onBulkSync={handleBulkSync}
              onBulkDelete={handleBulkDelete}
              onBulkScope={handleBulkScope}
              onBulkCompare={handleBulkCompare}
              onOpenAddModal={() =>
                openAddModal(activeEcosystem === 'all' ? 'javascript' : activeEcosystem, 'single')}
              onClearFilters={clearFilters}
            />
          {:else if activeView === 'compare'}
            {#await import('./components/CompareView.svelte') then { default: CompareView }}
              <CompareView
                {packages}
                dark={isDark}
                focusPackageId={compareFocusId}
                focusIds={compareFocusIds}
                onSelectPackage={(pkg) => openPackageDrawer(pkg, false)}
                onOpenAddModal={(eco) => openAddModal(eco ?? 'javascript', 'single')}
              />
            {/await}
          {:else if activeView === 'releases'}
            {#await import('./components/ReleasesView.svelte') then { default: ReleasesView }}
              <ReleasesView
                packages={filteredPackages}
                {activeChannel}
                onSelectPackage={(pkg) => openPackageDrawer(pkg, false)}
              />
            {/await}
          {:else}
            {#await import('./components/AppStatsView.svelte') then { default: AppStatsView }}
              <AppStatsView
                {packages}
                {settings}
                {isOnline}
                {storageKb}
                {storageBreakdown}
                {storageBackend}
                dark={isDark}
                syncing={syncingAll || Boolean(syncingId) || Boolean(serverSyncStatus?.running)}
                initialTab={statsTab}
                onUpdateSettings={handleUpdateSettings}
                onImportPackages={handleImportPackages}
                onResetDefaultSnapshot={handleResetDefaultSnapshot}
                onSyncAll={handleSyncAll}
              />
            {/await}
          {/if}
        </div>
      {/key}
    </main>
  </div>

  <!-- Offline Status Banner -->
  {#if !isOnline}
    <div transition:fade={{ duration: 150 }} class="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 shadow-sm dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
      <WifiOff class="h-3.5 w-3.5" />
      Offline Mode — Cached IndexedDB data active
    </div>
  {/if}

  <!-- Transient Action Notification -->
  {#if toastText}
    <div transition:fly={{ y: 10, duration: 180 }} class="fixed right-4 bottom-4 z-50 rounded-md border border-slate-200 bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg dark:border-slate-700 dark:bg-slate-800">
      {toastText}
    </div>
  {/if}

  {#if selectedPackage}
    {#await import('./components/PackageDetailDrawer.svelte') then { default: PackageDetailDrawer }}
      <PackageDetailDrawer
        pkg={selectedPackage}
        syncing={syncingId === selectedPackage.id || syncingAll}
        {isOnline}
        startEditing={selectedPackageEdit}
        dark={isDark}
        onClose={closePackageDrawer}
        onCopyLink={async () => {
          if (!selectedPackage) return;
          const link = new URL(window.location.href);
          link.hash = `pkg/${encodeURIComponent(selectedPackage.id)}`;
          try {
            await navigator.clipboard.writeText(link.href);
            showToast('Package link copied');
          } catch {
            showToast('Copy the package link from the address bar');
          }
        }}
        onSync={handleSyncOne}
        onTogglePin={handleTogglePin}
        onCompare={handleComparePackage}
        onUpdatePackage={handleUpdatePackage}
        onArchiveUpdated={handleArchiveUpdated}
        onDeletePackage={handleDeletePackage}
      />
    {/await}
  {/if}

  {#if showAddModal}
    <TrackPackageModal
      {isOnline}
      defaultEcosystem={addDefaultEcosystem}
      defaultTab={addDefaultTab}
      defaultScope={activeScope !== 'all' && activeScope !== 'unscoped'
        ? activeScope
        : settings.gitlabNamespace && settings.gitlabNamespace !== 'your-username'
          ? `@${settings.gitlabNamespace.replace(/^@/, '')}`
          : ''}
      existingPackageNames={packages.map((p) => p.name)}
      onClose={() => (showAddModal = false)}
      onAddPackage={handleAddPackage}
      onBatchAddPackages={handleBatchAddPackages}
      onImportManifest={handleImportManifest}
    />
  {/if}

  {#if showCommandPalette}
    <CommandPalette
      {packages}
      dark={isDark}
      {isOnline}
      onClose={() => (showCommandPalette = false)}
      onNavigate={(view, eco) => switchView(view, eco)}
      onSelectPackage={(pkg) => openPackageDrawer(pkg, false)}
      onOpenAddModal={(tab) =>
        openAddModal(activeEcosystem === 'all' ? 'javascript' : activeEcosystem, tab ?? 'single')}
      onSyncAll={handleSyncAll}
      onToggleTheme={toggleTheme}
    />
  {/if}
</div>
