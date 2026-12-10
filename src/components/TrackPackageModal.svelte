<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import {
    Boxes,
    Braces,
    Check,
    Code2,
    Cpu,
    Download,
    FileCode2,
    Gem,
    Loader2,
    Package,
    Search,
    Terminal,
    Upload,
    X,
  } from 'lucide-svelte';
  import {
    buildPackageRecordFromManifest,
    parseManifestContent,
    type ManifestParseResult,
  } from '../lib/manifests';
  import {
    buildPackageRecordFromDiscovery,
    discoverPackages,
    lookupPackageMetadata,
    type DiscoveredPackage,
  } from '../lib/registries';
  import type { Ecosystem, PackageRecord, RegistryChannel } from '../lib/types';
  import { ecosystemLabel, parseScope, primaryChannelForEcosystem, slugId } from '../lib/utils';

  interface Props {
    isOnline: boolean;
    defaultScope?: string;
    defaultEcosystem?: Ecosystem;
    defaultTab?: 'single' | 'discover' | 'manifest';
    existingPackageNames?: string[];
    onImportManifest?: (pkgs: PackageRecord[], syncLive: boolean) => void;
    onClose: () => void;
    onAddPackage: (pkg: PackageRecord, syncLive: boolean) => void;
    onBatchAddPackages?: (pkgs: PackageRecord[], syncLive: boolean) => void;
  }

  let {
    isOnline,
    defaultScope = '',
    defaultEcosystem = 'javascript',
    defaultTab = 'single',
    existingPackageNames = [],
    onImportManifest,
    onClose,
    onAddPackage,
    onBatchAddPackages,
  }: Props = $props();

  type DiscoverSource =
    | 'npm'
    | 'jsr'
    | 'rubygems'
    | 'pypi'
    | 'cargo'
    | 'composer'
    | 'nuget'
    | 'choco'
    | 'psgallery';

  let mode = $state<'single' | 'discover' | 'manifest'>('single');
  function focusPackageName(input: HTMLInputElement) {
    input.focus();
  }
  let ecosystem = $state<Ecosystem>('javascript');
  let lastDefaultEco: Ecosystem | null = null;
  let lastDefaultTab: string | null = null;

  $effect(() => {
    if (defaultTab && defaultTab !== lastDefaultTab) {
      lastDefaultTab = defaultTab;
      mode = defaultTab;
    }
  });

  $effect(() => {
    if (defaultEcosystem && defaultEcosystem !== lastDefaultEco) {
      lastDefaultEco = defaultEcosystem;
      ecosystem = defaultEcosystem;
    }
  });

  // Single package state
  let pkgName = $state('');
  let customScope = $state('');
  let description = $state('');
  let initialVersion = $state('');
  let homepage = $state<string | undefined>(undefined);
  let repository = $state<string | undefined>(undefined);

  let versionEdited = $state(false);
  let descriptionEdited = $state(false);
  let channelsEdited = $state(false);
  let jsrEdited = $state(false);

  let useNpm = $state(true);
  let useJsr = $state(false);
  let useJsdelivr = $state(true);
  let useUmd = $state(true);

  let npmSlug = $state('');
  let jsrSlug = $state('');
  let jsdelivrSlug = $state('');
  let umdSlug = $state('');
  let singleChannelSlug = $state('');

  let syncOnAdd = $state(true);

  let lookupState = $state<'idle' | 'loading' | 'found' | 'not-found'>('idle');
  let detectedSummary = $state('');
  let submitting = $state(false);
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let activeLookupSeq = 0;

  // Bulk Discover state
  let discoverSource = $state<DiscoverSource>('npm');
  let discoverQuery = $state('');
  let discovering = $state(false);
  let discoverError = $state('');
  let discoveredList = $state<DiscoveredPackage[]>([]);
  let selectedNames = $state<Record<string, boolean>>({});
  let discoverScopeOverride = $state('');

  $effect(() => {
    if (defaultScope && !discoverQuery) {
      discoverQuery = defaultScope;
    }
  });

  const existingSet = $derived(new Set(existingPackageNames.map((n) => n.toLowerCase())));

  const ecosystemOptions: Array<{
    id: Ecosystem;
    label: string;
    icon: typeof Braces;
    placeholder: string;
    registryTitle: string;
    registryHint: string;
    examples: Array<{ label: string; name: string; jsr?: boolean }>;
  }> = [
    {
      id: 'javascript',
      label: 'JS Library',
      icon: Braces,
      placeholder: '@myorg/my-lib, my-lib, or gh/user/repo',
      registryTitle: 'Channels & Registry Identifiers',
      registryHint: 'Tracks npm, JSR, jsDelivr CDN hits, and UMD/unpkg.',
      examples: [
        { label: 'svelte', name: 'svelte' },
        { label: '@std/json', name: '@std/json', jsr: true },
      ],
    },
    {
      id: 'ruby',
      label: 'RubyGems',
      icon: Gem,
      placeholder: 'rack, sidekiq, rails...',
      registryTitle: 'RubyGems Identifier',
      registryHint: 'Syncs metadata & releases from RubyGems.org and daily trends via BestGems.',
      examples: [
        { label: 'rack', name: 'rack' },
        { label: 'rails', name: 'rails' },
      ],
    },
    {
      id: 'python',
      label: 'Python',
      icon: Terminal,
      placeholder: 'httpx, pydantic, fastapi...',
      registryTitle: 'PyPI Package Identifier',
      registryHint: 'Syncs releases & metadata from PyPI.org and daily downloads from pypistats.org.',
      examples: [
        { label: 'httpx', name: 'httpx' },
        { label: 'pydantic', name: 'pydantic' },
      ],
    },
    {
      id: 'rust',
      label: 'Cargo',
      icon: Cpu,
      placeholder: 'serde, tokio, axum...',
      registryTitle: 'crates.io Crate Identifier',
      registryHint: 'Syncs crate metadata, versions, and 90-day daily download stats from crates.io.',
      examples: [
        { label: 'serde', name: 'serde' },
        { label: 'tokio', name: 'tokio' },
      ],
    },
    {
      id: 'php',
      label: 'Composer',
      icon: Code2,
      placeholder: 'laravel/framework, guzzlehttp/guzzle...',
      registryTitle: 'Packagist vendor/package Identifier',
      registryHint: 'Syncs releases, total downloads, and daily install stats from Packagist.org.',
      examples: [
        { label: 'laravel/framework', name: 'laravel/framework' },
        { label: 'monolog/monolog', name: 'monolog/monolog' },
      ],
    },
    {
      id: 'dotnet',
      label: 'NuGet',
      icon: Boxes,
      placeholder: 'Newtonsoft.Json, Serilog, Dapper...',
      registryTitle: 'NuGet Package ID',
      registryHint: 'Syncs package metadata, publish dates, and total downloads from NuGet v3 API.',
      examples: [
        { label: 'Newtonsoft.Json', name: 'Newtonsoft.Json' },
        { label: 'Serilog', name: 'Serilog' },
      ],
    },
    {
      id: 'chocolatey',
      label: 'Chocolatey',
      icon: Package,
      placeholder: 'git, nodejs, 7zip...',
      registryTitle: 'Chocolatey Package ID',
      registryHint: 'Syncs package versions, sizes, and download counts from Chocolatey OData v2.',
      examples: [
        { label: 'git', name: 'git' },
        { label: '7zip', name: '7zip' },
      ],
    },
    {
      id: 'powershell',
      label: 'PSGallery',
      icon: Download,
      placeholder: 'Pester, Az, PSScriptAnalyzer...',
      registryTitle: 'PowerShell Gallery Module ID',
      registryHint: 'Syncs module versions and download statistics from PowerShell Gallery OData v2.',
      examples: [
        { label: 'Pester', name: 'Pester' },
        { label: 'PSScriptAnalyzer', name: 'PSScriptAnalyzer' },
      ],
    },
    {
      id: 'elixir',
      label: 'Elixir',
      icon: Gem,
      placeholder: 'phoenix, ecto, plug...',
      registryTitle: 'Hex.pm Package Name',
      registryHint: 'Syncs releases, lifetime downloads, and repository metadata from Hex.pm.',
      examples: [
        { label: 'phoenix', name: 'phoenix' },
        { label: 'ecto', name: 'ecto' },
      ],
    },
    {
      id: 'linux',
      label: 'Linux',
      icon: Terminal,
      placeholder: 'org.mozilla.firefox, neovim, vlc...',
      registryTitle: 'Linux Package ID (Flathub / AUR / Snap / APT / RPM)',
      registryHint: 'Tracks Flathub installs, Arch AUR votes, Snapcraft, Debian APT, and Fedora RPM.',
      examples: [
        { label: 'Flathub Firefox', name: 'org.mozilla.firefox' },
        { label: 'AUR paru', name: 'paru' },
      ],
    },
    {
      id: 'packages',
      label: 'GH / GL',
      icon: Package,
      placeholder: 'owner/container/pkg or group/project...',
      registryTitle: 'GitHub or GitLab Package Path',
      registryHint: 'Unified interface for GitHub Packages (owner/type/name) and GitLab Package Registry (group/project).',
      examples: [
        { label: 'gitlab-org/gitlab', name: 'gitlab-org/gitlab' },
      ],
    },
    {
      id: 'docker',
      label: 'Docker Hub',
      icon: Package,
      placeholder: 'library/nginx, library/redis...',
      registryTitle: 'Docker Hub Repository',
      registryHint: 'Syncs pull counts, tags, image sizes, and descriptions from Docker Hub v2.',
      examples: [
        { label: 'nginx', name: 'library/nginx' },
        { label: 'library/redis', name: 'library/redis' },
      ],
    },
    {
      id: 'vscode',
      label: 'VS Code',
      icon: Code2,
      placeholder: 'esbenp.prettier-vscode, ms-python.python...',
      registryTitle: 'Extension ID (publisher.extension)',
      registryHint: 'Tracks installs, versions, and metadata across both VS Code Marketplace and Open VSX.',
      examples: [
        { label: 'Prettier', name: 'esbenp.prettier-vscode' },
        { label: 'ESLint', name: 'dbaeumer.vscode-eslint' },
      ],
    },
  ];

  const activeMeta = $derived(
    ecosystemOptions.find((e) => e.id === ecosystem) ?? ecosystemOptions[0]
  );

  function normalizeScopePrefix(raw: string): string {
    const t = raw.trim();
    if (!t || t === 'unscoped') return '';
    return t.startsWith('@') ? t : `@${t}`;
  }

  function extractBareName(rawPkg: string): string {
    const t = rawPkg.trim();
    if (!t.startsWith('gh/') && !t.startsWith('npm/') && t.includes('/')) {
      return t.slice(t.indexOf('/') + 1);
    }
    return t;
  }

  function normalizeJsName(rawPkg: string): string {
    const t = rawPkg.trim();
    if (!t || t.startsWith('@') || t.startsWith('gh/') || t.startsWith('npm/') || !t.includes('/')) {
      return t;
    }
    return `@${t}`;
  }

  function computeJsrFromScope(rawPkg: string, scopeStr: string): string {
    const bare = extractBareName(rawPkg);
    const trimmed = rawPkg.trim();
    if (!bare || trimmed.startsWith('gh/')) return '';
    const pkgScope =
      trimmed.includes('/') && !trimmed.startsWith('npm/')
        ? normalizeScopePrefix(trimmed.split('/')[0])
        : '';
    const scopePrefix = normalizeScopePrefix(scopeStr) || pkgScope;
    if (!scopePrefix) return '';
    return `${scopePrefix}/${bare}`;
  }

  const detectedScope = $derived.by(() => {
    if (ecosystem !== 'javascript') {
      return customScope.trim() || parseScope(pkgName, ecosystem);
    }
    return normalizeScopePrefix(customScope) || parseScope(normalizeJsName(pkgName), 'javascript');
  });

  function canQuery(name: string, eco: Ecosystem, jsrCandidate: string): boolean {
    const trimmed = name.trim();
    if (eco === 'php') {
      return trimmed.includes('/') && !trimmed.endsWith('/') && trimmed.length >= 3;
    }
    if (eco !== 'javascript') {
      return trimmed.length >= 2;
    }
    const jsr = jsrCandidate.trim();
    const ghOk = trimmed.startsWith('gh/') && trimmed.slice(3).includes('/');
    const npmOk =
      !trimmed.startsWith('gh/') &&
      trimmed.length >= 2 &&
      !trimmed.endsWith('/') &&
      (!trimmed.startsWith('@') || trimmed.includes('/'));
    const jsrOk =
      jsr.startsWith('@') && jsr.includes('/') && !jsr.endsWith('/') && jsr.length >= 4;
    return npmOk || ghOk || jsrOk;
  }

  async function runLookup(targetName: string, eco: Ecosystem, targetJsr: string) {
    const clean = targetName.trim();
    const cleanJsr = targetJsr.trim();
    if (!isOnline || !canQuery(clean, eco, cleanJsr)) {
      lookupState = 'idle';
      detectedSummary = '';
      return;
    }

    const seq = ++activeLookupSeq;
    lookupState = 'loading';
    detectedSummary = '';

    const result = await lookupPackageMetadata(clean, eco, cleanJsr);
    if (seq !== activeLookupSeq) return;

    if (result.found) {
      lookupState = 'found';
      if (!versionEdited && result.latestVersion) {
        initialVersion = result.latestVersion;
      }
      if (!descriptionEdited && result.description) {
        description = result.description;
      }
      homepage = result.homepage;
      repository = result.repository;

      if (eco === 'javascript') {
        if (!channelsEdited) {
          useNpm = result.hasNpm;
          useJsr = result.hasJsr;
          useJsdelivr = result.hasJsdelivr;
          useUmd = result.hasUmd;
          if (result.hasNpm && !npmSlug) npmSlug = clean;
          if (result.hasJsr && !jsrSlug && cleanJsr) jsrSlug = cleanJsr;
          if (result.hasJsdelivr && !jsdelivrSlug) jsdelivrSlug = clean;
          if (result.hasUmd && !umdSlug) umdSlug = clean;
        } else if (result.hasJsr && jsrEdited) {
          useJsr = true;
        }
      }

      const foundChannels: string[] = [];
      if (result.hasNpm) foundChannels.push('npm');
      if (result.hasJsr) foundChannels.push('JSR');
      if (result.hasJsdelivr) foundChannels.push('jsDelivr');
      if (result.hasUmd) foundChannels.push('UMD');
      if (result.hasRubygems) foundChannels.push('RubyGems');
      if (result.hasPypi) foundChannels.push('PyPI');
      if (result.hasCargo) foundChannels.push('Cargo');
      if (result.hasComposer) foundChannels.push('Composer');
      if (result.hasNuget) foundChannels.push('NuGet');
      if (result.hasChoco) foundChannels.push('Chocolatey');
      if (result.hasPsgallery) foundChannels.push('PSGallery');
      detectedSummary = `Found v${result.latestVersion} on ${foundChannels.join(' · ')}`;
    } else {
      lookupState = 'not-found';
      detectedSummary = 'Registry lookup returned no match. Check the name or add it to sync later.';
    }
  }

  function scheduleLookup(nameVal: string, eco: Ecosystem, jsrVal: string) {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!isOnline || !canQuery(nameVal, eco, jsrVal)) {
      lookupState = 'idle';
      detectedSummary = '';
      return;
    }
    debounceTimer = setTimeout(() => {
      runLookup(nameVal, eco, jsrVal);
    }, 320);
  }

  function switchEcosystem(next: Ecosystem) {
    ecosystem = next;
    versionEdited = false;
    descriptionEdited = false;
    channelsEdited = false;
    jsrEdited = false;
    initialVersion = '';
    description = '';
    lookupState = 'idle';
    detectedSummary = '';
    singleChannelSlug = pkgName.trim();
    if (pkgName.trim()) {
      handleNameInput(pkgName);
    }
  }

  function handleNameInput(val: string) {
    pkgName = val;
    const trimmed = val.trim();

    if (ecosystem !== 'javascript') {
      singleChannelSlug = trimmed;
    } else {
      const normalized = normalizeJsName(trimmed);
      if (!channelsEdited) {
        const isGh = trimmed.startsWith('gh/');
        npmSlug = isGh ? '' : normalized;
        jsdelivrSlug = normalized;
        umdSlug = isGh ? '' : normalized;
        if (isGh) {
          useNpm = false;
          useUmd = false;
          useJsdelivr = true;
        }
      }
      if (!jsrEdited) {
        const nextJsr = computeJsrFromScope(trimmed, customScope || defaultScope);
        jsrSlug = nextJsr;
        useJsr = Boolean(nextJsr && (trimmed.startsWith('@') || (trimmed.includes('/') && !trimmed.startsWith('gh/'))));
      }
    }
    scheduleLookup(trimmed, ecosystem, jsrSlug);
  }

  function handleScopeInput(val: string) {
    customScope = val;
    if (ecosystem === 'javascript' && !jsrEdited) {
      const nextJsr = computeJsrFromScope(pkgName, val || defaultScope);
      jsrSlug = nextJsr;
      if (nextJsr && !channelsEdited) {
        useJsr = true;
      }
    }
    scheduleLookup(pkgName, ecosystem, jsrSlug);
  }

  function handleJsrSlugInput(val: string) {
    jsrSlug = val;
    jsrEdited = true;
    channelsEdited = true;
    if (val.trim().startsWith('@') && val.trim().includes('/')) {
      useJsr = true;
    }
    scheduleLookup(pkgName, ecosystem, val);
  }

  function applyPreset(name: string, eco: Ecosystem = 'javascript', jsr = false) {
    ecosystem = eco;
    pkgName = name;
    customScope = '';
    versionEdited = false;
    descriptionEdited = false;
    channelsEdited = false;
    jsrEdited = false;
    initialVersion = '';
    description = '';

    if (eco !== 'javascript') {
      singleChannelSlug = name;
    } else {
      const isGh = name.startsWith('gh/');
      npmSlug = isGh ? '' : name;
      jsdelivrSlug = name;
      umdSlug = isGh ? '' : name;
      useNpm = !isGh;
      useJsdelivr = true;
      useUmd = !jsr && !isGh;
      const nextJsr = computeJsrFromScope(name, defaultScope);
      jsrSlug = jsr ? name : nextJsr;
      useJsr = jsr;
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    runLookup(name, eco, jsrSlug);
  }

  async function submitSingle(e: SubmitEvent) {
    e.preventDefault();
    const cleanName = pkgName.trim();
    if (!cleanName || submitting) return;

    submitting = true;
    try {
      if (isOnline && !initialVersion.trim() && canQuery(cleanName, ecosystem, jsrSlug)) {
        await runLookup(cleanName, ecosystem, jsrSlug);
      }

      const resolvedVersion = initialVersion.trim();

      const normalizedJs = ecosystem === 'javascript' ? normalizeJsName(cleanName) : cleanName;
      const primaryCh = primaryChannelForEcosystem(ecosystem);
      const slugVal = singleChannelSlug.trim() || cleanName;

      const channels =
        ecosystem === 'javascript'
          ? {
              npm: useNpm ? (npmSlug.trim() || normalizedJs) : undefined,
              jsr: useJsr
                ? jsrSlug.trim() ||
                  computeJsrFromScope(cleanName, customScope || defaultScope) ||
                  undefined
                : undefined,
              jsdelivr: useJsdelivr ? (jsdelivrSlug.trim() || normalizedJs) : undefined,
              umd: useUmd ? (umdSlug.trim() || normalizedJs) : undefined,
            }
          : ecosystem === 'vscode'
            ? { vscode: slugVal, openvsx: slugVal }
            : { [primaryCh]: slugVal };

      const record: PackageRecord = {
        id: `${slugId(cleanName)}-${Date.now().toString(36)}`,
        name: cleanName,
        ecosystem,
        scope: detectedScope,
        description: description.trim(),
        homepage,
        repository,
        channels,
        latestVersion: resolvedVersion,
        dailySeries: [],
        releases: [],
        lastSyncedAt: null,
        syncSource: 'manual',
      };

      onAddPackage(record, isOnline && syncOnAdd);
    } finally {
      submitting = false;
    }
  }

  async function runDiscover(e?: SubmitEvent) {
    e?.preventDefault();
    if (!isOnline || !discoverQuery.trim() || discovering) return;
    discovering = true;
    discoverError = '';
    discoveredList = [];
    selectedNames = {};

    try {
      const results = await discoverPackages(discoverQuery, discoverSource);
      discoveredList = results;
      const nextSelected: Record<string, boolean> = {};
      for (const item of results) {
        if (!existingSet.has(item.name.toLowerCase())) {
          nextSelected[item.name] = true;
        }
      }
      selectedNames = nextSelected;
      if (results.length === 0) {
        discoverError = 'No packages found for that query.';
      }
    } catch {
      discoverError = 'Lookup failed. Check connectivity and try again.';
    } finally {
      discovering = false;
    }
  }

  const selectedDiscoveredCount = $derived(
    discoveredList.filter((d) => selectedNames[d.name] && !existingSet.has(d.name.toLowerCase())).length
  );

  function importDiscovered() {
    const chosen = discoveredList.filter(
      (d) => selectedNames[d.name] && !existingSet.has(d.name.toLowerCase())
    );
    if (chosen.length === 0) return;

    const scopeOverride = discoverScopeOverride.trim();
    const records = chosen.map((item) => {
      const rec = buildPackageRecordFromDiscovery(item);
      if (scopeOverride) rec.scope = scopeOverride;
      return rec;
    });

    if (onBatchAddPackages) {
      onBatchAddPackages(records, isOnline && syncOnAdd);
    } else {
      for (const r of records) {
        onAddPackage(r, isOnline && syncOnAdd);
      }
    }
  }

  // Manifest Importer State
  let manifestFilename = $state('package.json');
  let manifestText = $state('');
  let manifestIncludeDev = $state(false);
  let manifestScopeOverride = $state('');
  let manifestSelected = $state<Record<string, boolean>>({});
  let manifestDragActive = $state(false);

  const parsedManifest = $derived<ManifestParseResult | null>(
    parseManifestContent(manifestFilename, manifestText, manifestIncludeDev)
  );

  $effect(() => {
    if (!parsedManifest) {
      manifestSelected = {};
      return;
    }
    const next: Record<string, boolean> = {};
    for (const p of parsedManifest.packages) {
      next[p.name] = true;
    }
    manifestSelected = next;

  });

  const manifestSelectedCount = $derived(
    (parsedManifest?.packages ?? []).filter(
      (p) => manifestSelected[p.name]
    ).length
  );

  async function handleManifestFile(file: File | undefined) {
    if (!file) return;
    manifestFilename = file.name;
    manifestScopeOverride = '';
    manifestText = await file.text();
  }

  function importManifestPackages() {
    if (!parsedManifest) return;
    const chosen = parsedManifest.packages.filter(
      (p) => manifestSelected[p.name]
    );
    if (chosen.length === 0) return;

    const project = manifestScopeOverride.trim() || parsedManifest.projectName;
    if (!project) return;
    const scope = manifestScopeOverride.trim() || parsedManifest.projectScope;
    const records = chosen.map((item) =>
      buildPackageRecordFromManifest(
        item.name,
        parsedManifest.ecosystem,
        scope,
        {
          repoName: project,
          pinnedVersion: item.version ?? '',
          file: manifestFilename || parsedManifest.detectedFormat,
          dev: item.dev,
        }
      )
    );

    if (onImportManifest) {
      onImportManifest(records, isOnline && syncOnAdd);
    } else if (onBatchAddPackages) {
      onBatchAddPackages(records, isOnline && syncOnAdd);
    } else {
      for (const r of records) {
        onAddPackage(r, isOnline && syncOnAdd);
      }
    }
  }
</script>

<div
  transition:fade={{ duration: 150 }}
  class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
  role="dialog"
  aria-modal="true"
  aria-label="Track Package"
>
  <div
    transition:fly={{ y: 12, duration: 200, easing: cubicOut }}
    class="smooth-scroll max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
  >
    <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
      <div>
        <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">Track Package</h2>
        <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Monitor JS, Ruby, Python, Cargo, Composer, NuGet, Chocolatey, or PSGallery packages.
        </p>
      </div>
      <button
        type="button"
        onclick={onClose}
        aria-label="Close modal"
        class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <!-- Mode Switcher -->
    <div class="border-b border-slate-200 px-5 py-2.5 dark:border-slate-800">
      <div class="inline-flex flex-wrap rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950">
        <button
          type="button"
          onclick={() => (mode = 'single')}
          class="rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer {mode === 'single'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
        >
          Single Package
        </button>
        <button
          type="button"
          onclick={() => (mode = 'discover')}
          class="rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer {mode === 'discover'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
        >
          Discover Scope / Search
        </button>
        <button
          type="button"
          onclick={() => (mode = 'manifest')}
          class="inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer {mode === 'manifest'
            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
            : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'}"
        >
          <FileCode2 class="h-3.5 w-3.5" />
          Import Manifest
        </button>
      </div>
    </div>

    {#if mode === 'single'}
      <form onsubmit={submitSingle} class="space-y-4 px-5 py-4">
        <!-- Ecosystem Selector -->
        <div>
          <div class="text-xs font-medium text-slate-700 dark:text-slate-300">Package Ecosystem</div>
          <div class="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {#each ecosystemOptions as opt}
              {@const Icon = opt.icon}
              <button
                type="button"
                onclick={() => switchEcosystem(opt.id)}
                class="inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer {ecosystem === opt.id
                  ? 'border-[var(--accent-500)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'}"
              >
                <Icon class="h-3.5 w-3.5 shrink-0" />
                {opt.label}
              </button>
            {/each}
          </div>
        </div>

        <!-- Contextual Quick Examples -->
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>Examples:</span>
          {#each activeMeta.examples as ex, i}
            {#if i > 0}<span>·</span>{/if}
            <button
              type="button"
              onclick={() => applyPreset(ex.name, ecosystem, ex.jsr ?? false)}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              {ex.label}
            </button>
          {/each}
        </div>

        <div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label class="block text-xs font-medium text-slate-700 sm:col-span-3 dark:text-slate-300">
              Package Name
              <input
                type="text"
                required
                use:focusPackageName
                value={pkgName}
                oninput={(e) => handleNameInput((e.currentTarget as HTMLInputElement).value)}
                placeholder={activeMeta.placeholder}
                class="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>

          </div>

          {#if lookupState === 'loading'}
            <div class="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Loader2 class="h-3 w-3 animate-spin" />
              <span>Looking up latest version on {activeMeta.label} registry...</span>
            </div>
          {:else if lookupState === 'found'}
            <div class="mt-1.5 flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check class="h-3 w-3" />
              <span class="font-mono">{detectedSummary}</span>
            </div>
          {:else if lookupState === 'not-found'}
            <div class="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
              {detectedSummary}
            </div>
          {/if}
        </div>

        <details class="rounded-md border border-slate-200 p-3 dark:border-slate-800">
          <summary class="cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">Advanced tracking options</summary>
          <div class="mt-3 space-y-3">
                <label class="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Scope / Group
                  <input
                    type="text"
                    value={customScope}
                    oninput={(e) => handleScopeInput((e.currentTarget as HTMLInputElement).value)}
                    placeholder={ecosystem === 'javascript'
                      ? defaultScope || parseScope(pkgName, 'javascript')
                      : parseScope(pkgName, ecosystem)}
                    class="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label class="block text-xs font-medium text-slate-700 sm:col-span-2 dark:text-slate-300">
                Description (auto-filled)
                <input
                  type="text"
                  value={description}
                  oninput={(e) => {
                    description = (e.currentTarget as HTMLInputElement).value;
                    descriptionEdited = true;
                  }}
                  placeholder="Auto-populated from registry"
                  class="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label class="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Version (auto-detected)
                <input
                  type="text"
                  value={initialVersion}
                  oninput={(e) => {
                    initialVersion = (e.currentTarget as HTMLInputElement).value;
                    versionEdited = true;
                  }}
                  placeholder={isOnline ? 'Auto-detected' : '1.0.0'}
                  class="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            </div>

            <!-- Ecosystem-specific Channel Config -->
            {#if ecosystem === 'javascript'}
              <div class="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-medium text-slate-700 dark:text-slate-300">Channels & Registry Identifiers</span>
                  {#if jsrEdited}
                    <button
                      type="button"
                      onclick={() => {
                        jsrEdited = false;
                        jsrSlug = computeJsrFromScope(pkgName, customScope || defaultScope);
                        scheduleLookup(pkgName, ecosystem, jsrSlug);
                      }}
                      class="text-[11px] text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      Sync JSR from scope
                    </button>
                  {/if}
                </div>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      bind:checked={useNpm}
                      onchange={() => (channelsEdited = true)}
                      class="rounded border-slate-300"
                    />
                    <span class="w-16 shrink-0">npm</span>
                    <input
                      type="text"
                      disabled={!useNpm}
                      bind:value={npmSlug}
                      oninput={() => (channelsEdited = true)}
                      placeholder={pkgName || 'pkg-name'}
                      class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>

                  <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      bind:checked={useJsr}
                      onchange={() => (channelsEdited = true)}
                      class="rounded border-slate-300"
                    />
                    <span class="w-16 shrink-0">JSR</span>
                    <input
                      type="text"
                      value={jsrSlug}
                      oninput={(e) => handleJsrSlugInput((e.currentTarget as HTMLInputElement).value)}
                      placeholder={computeJsrFromScope(pkgName, customScope || defaultScope) || '@jsr-scope/pkg'}
                      class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </label>

                  <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      bind:checked={useJsdelivr}
                      onchange={() => (channelsEdited = true)}
                      class="rounded border-slate-300"
                    />
                    <span class="w-16 shrink-0">jsDelivr</span>
                    <input
                      type="text"
                      disabled={!useJsdelivr}
                      bind:value={jsdelivrSlug}
                      oninput={() => (channelsEdited = true)}
                      placeholder={pkgName || 'pkg-name or gh/user/repo'}
                      class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>

                  <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      bind:checked={useUmd}
                      onchange={() => (channelsEdited = true)}
                      class="rounded border-slate-300"
                    />
                    <span class="w-16 shrink-0">UMD/unpkg</span>
                    <input
                      type="text"
                      disabled={!useUmd}
                      bind:value={umdSlug}
                      oninput={() => (channelsEdited = true)}
                      placeholder={pkgName || 'pkg-name'}
                      class="h-7 w-full rounded border border-slate-200 bg-white px-2 font-mono text-[11px] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                </div>
              </div>
            {:else}
              <div class="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <label class="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {activeMeta.registryTitle}
                  <input
                    type="text"
                    bind:value={singleChannelSlug}
                    placeholder={pkgName || activeMeta.placeholder}
                    class="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>
                <p class="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {activeMeta.registryHint}
                </p>
              </div>
            {/if}

          </div>
        </details>

        <label class="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input type="checkbox" bind:checked={syncOnAdd} disabled={!isOnline} class="rounded border-slate-300" />
          <span>Fetch download statistics & release history immediately {isOnline ? '' : '(Offline — will store locally)'}</span>
        </label>

        <div class="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <button
            type="button"
            onclick={onClose}
            class="rounded-md border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            class="rounded-md bg-[var(--accent-600)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-700)] disabled:opacity-50 cursor-pointer transition-colors"
          >
            {submitting ? 'Resolving...' : 'Add Package'}
          </button>
        </div>
      </form>
    {:else if mode === 'discover'}
      <!-- Discover Scope / Search Mode -->
      <div class="space-y-4 px-5 py-4">
        <form onsubmit={runDiscover} class="space-y-3">
          <div class="flex flex-col gap-2 sm:flex-row">
            <select
              bind:value={discoverSource}
              class="h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="npm">npm (scope / maintainer:)</option>
              <option value="jsr">JSR (@scope)</option>
              <option value="rubygems">RubyGems (query / owner:)</option>
              <option value="pypi">PyPI (comma-separated)</option>
              <option value="cargo">Cargo / crates.io</option>
              <option value="composer">Composer / Packagist</option>
              <option value="nuget">NuGet (.NET)</option>
              <option value="choco">Chocolatey</option>
              <option value="psgallery">PSGallery</option>
            </select>
            <div class="relative flex-1">
              <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                required
                bind:value={discoverQuery}
                placeholder={discoverSource === 'npm'
                  ? '@scope or maintainer:username'
                  : discoverSource === 'jsr'
                    ? '@std or @your-scope'
                    : discoverSource === 'rubygems'
                      ? 'owner:handle or gem search'
                      : discoverSource === 'pypi'
                        ? 'httpx, pydantic, fastapi'
                        : discoverSource === 'composer'
                          ? 'laravel, symfony, guzzle'
                          : 'Search package name or keyword...'}
                class="h-9 w-full rounded-md border border-slate-200 bg-white pr-3 pl-8 font-mono text-xs text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={!isOnline || discovering}
              class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 cursor-pointer shrink-0"
            >
              {#if discovering}
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
              {/if}
              Search
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Try:</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'npm';
                discoverQuery = '@sveltejs';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              @sveltejs
            </button>
            <span>·</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'cargo';
                discoverQuery = 'serde';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              cargo:serde
            </button>
            <span>·</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'composer';
                discoverQuery = 'laravel';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              composer:laravel
            </button>
            <span>·</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'nuget';
                discoverQuery = 'Serilog';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              nuget:Serilog
            </button>
            <span>·</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'choco';
                discoverQuery = 'vscode';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              choco:vscode
            </button>
            <span>·</span>
            <button
              type="button"
              onclick={() => {
                discoverSource = 'psgallery';
                discoverQuery = 'Pester';
                runDiscover();
              }}
              class="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              psgallery:Pester
            </button>
          </div>
        </form>

        {#if !isOnline}
          <p class="text-xs text-amber-600 dark:text-amber-400">
            Package discovery requires an active network connection.
          </p>
        {:else if discoverError}
          <p class="text-xs text-slate-500 dark:text-slate-400">{discoverError}</p>
        {:else if discoveredList.length > 0}
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span>{discoveredList.length} packages found</span>
              <input
                type="text"
                bind:value={discoverScopeOverride}
                placeholder="Optional Scope Group override"
                class="h-7 w-48 rounded border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div class="smooth-scroll max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {#each discoveredList as item (item.name)}
                {@const alreadyTracked = existingSet.has(item.name.toLowerCase())}
                <label class="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 {alreadyTracked ? 'opacity-55' : ''}">
                  <input
                    type="checkbox"
                    disabled={alreadyTracked}
                    checked={Boolean(selectedNames[item.name])}
                    onchange={(e) => {
                      selectedNames = {
                        ...selectedNames,
                        [item.name]: (e.currentTarget as HTMLInputElement).checked,
                      };
                    }}
                    class="mt-0.5 rounded border-slate-300"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-baseline justify-between gap-2">
                      <span class="truncate font-mono font-medium text-slate-900 dark:text-slate-100">{item.name}</span>
                      <span class="font-mono text-[11px] text-slate-400 shrink-0">
                        {alreadyTracked ? 'Tracked' : `v${item.version}`}
                      </span>
                    </div>
                    {#if item.description}
                      <p class="truncate text-[11px] text-slate-500 dark:text-slate-400">{item.description}</p>
                    {/if}
                  </div>
                </label>
              {/each}
            </div>
          </div>
        {/if}

        <div class="flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <label class="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input type="checkbox" bind:checked={syncOnAdd} disabled={!isOnline} class="rounded border-slate-300" />
            <span>Sync stats after import</span>
          </label>
          <div class="flex gap-2">
            <button
              type="button"
              onclick={onClose}
              class="rounded-md border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onclick={importDiscovered}
              disabled={selectedDiscoveredCount === 0}
              class="rounded-md bg-[var(--accent-600)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-700)] disabled:opacity-50 cursor-pointer transition-colors"
            >
              Import {selectedDiscoveredCount > 0 ? `(${selectedDiscoveredCount})` : ''}
            </button>
          </div>
        </div>
      </div>
    {:else}
      <!-- Import Manifest / Lockfile Mode -->
      <div class="space-y-4 px-5 py-4">
        <div
          role="region"
          aria-label="Drop project manifest file"
          ondragover={(e) => {
            e.preventDefault();
            manifestDragActive = true;
          }}
          ondragleave={() => (manifestDragActive = false)}
          ondrop={(e) => {
            e.preventDefault();
            manifestDragActive = false;
            handleManifestFile(e.dataTransfer?.files?.[0]);
          }}
          class="flex flex-col items-center justify-center rounded-md border border-dashed px-4 py-4 text-center transition-colors {manifestDragActive
            ? 'border-[var(--accent-500)] bg-[var(--accent-soft)]'
            : 'border-slate-300 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-950/70'}"
        >
          <p class="text-xs font-medium text-slate-700 dark:text-slate-300">
            Drop <span class="font-mono">package.json</span>, <span class="font-mono">Cargo.toml</span>, <span class="font-mono">requirements.txt</span>, <span class="font-mono">pyproject.toml</span>, <span class="font-mono">Gemfile</span>, <span class="font-mono">composer.json</span>, or <span class="font-mono">*.csproj</span>
          </p>
          <label class="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
            <Upload class="h-3.5 w-3.5" /> Choose Manifest File
            <input
              type="file"
              accept=".json,.toml,.txt,.csproj,Gemfile"
              onchange={(e) => handleManifestFile((e.currentTarget as HTMLInputElement).files?.[0])}
              class="sr-only"
            />
          </label>
        </div>

        <div>
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-medium text-slate-700 dark:text-slate-300">Or paste manifest content</span>
            <div class="flex items-center gap-2">
              <label class="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Filename hint</span>
                <input
                  type="text"
                  bind:value={manifestFilename}
                  class="h-6 w-28 rounded border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                />
              </label>
            </div>
          </div>
          <textarea
            rows={4}
            bind:value={manifestText}
            placeholder={'{\n  "name": "@acme/web",\n  "dependencies": { "svelte": "^5.0.0", "lucide-svelte": "^1.0.0" }\n}'}
            class="smooth-scroll mt-1.5 w-full rounded-md border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-900 focus:border-[var(--accent-500)] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          ></textarea>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <label class="flex items-center gap-2 text-slate-600 dark:text-slate-400">
            <input type="checkbox" bind:checked={manifestIncludeDev} class="rounded border-slate-300" />
            <span>Include dev / optional dependencies</span>
          </label>
          {#if parsedManifest}
            <span class="font-mono text-[var(--accent-text)]">
              Detected {parsedManifest.detectedFormat} · {ecosystemLabel(parsedManifest.ecosystem)} ({parsedManifest.packages.length} deps)
            </span>
          {/if}
        </div>

        {#if parsedManifest && parsedManifest.packages.length > 0}
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>{manifestSelectedCount} ready to import</span>
              <input
                type="text"
                bind:value={manifestScopeOverride}
                aria-label="Project name"
                placeholder={parsedManifest.projectName || 'Name this project'}
                class="h-7 w-48 rounded border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div class="smooth-scroll max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {#each parsedManifest.packages as dep (dep.name)}
                <label class="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <span class="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(manifestSelected[dep.name])}
                      onchange={(e) => {
                        manifestSelected = {
                          ...manifestSelected,
                          [dep.name]: (e.currentTarget as HTMLInputElement).checked,
                        };
                      }}
                      class="rounded border-slate-300"
                    />
                    <span class="truncate font-mono text-slate-900 dark:text-slate-100">{dep.name}</span>
                  </span>
                  <span class="font-mono text-[10px] text-slate-400 shrink-0">
                    {dep.version || 'Any version'} · {dep.dev ? 'dev' : 'prod'}
                  </span>
                </label>
              {/each}
            </div>
          </div>
        {:else if manifestText.trim()}
          <p class="text-xs text-amber-600 dark:text-amber-400">
            No dependencies recognized. Verify the filename hint matches your manifest format.
          </p>
        {/if}

        <div class="flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <label class="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input type="checkbox" bind:checked={syncOnAdd} disabled={!isOnline} class="rounded border-slate-300" />
            <span>Sync telemetry after import</span>
          </label>
          <div class="flex gap-2">
            <button
              type="button"
              onclick={onClose}
              class="rounded-md border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onclick={importManifestPackages}
              disabled={manifestSelectedCount === 0 || !(manifestScopeOverride.trim() || parsedManifest?.projectName)}
              class="rounded-md bg-[var(--accent-600)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-700)] disabled:opacity-50 cursor-pointer transition-colors"
            >
              Import {manifestSelectedCount > 0 ? `(${manifestSelectedCount})` : ''}
            </button>
          </div>
        </div>
      </div>
    {/if}
  </div>
</div>
