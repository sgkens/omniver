# Omniver Feature & Implementation Tracker

Status legend: `[x]` Implemented & verified · `[~]` In progress · `[ ]` Planned

## Approved Enhancement Roadmap (10 Features)

1. **[x] Project Manifest & Lockfile Batch Importer**
    - Support drag-and-drop file upload and raw paste for `package.json`, `Cargo.toml`, `requirements.txt`, `pyproject.toml`, `Gemfile`, `composer.json`, and `*.csproj`.
    - Auto-detect ecosystem & project scope, filter already-tracked packages, allow toggling dev dependencies, and batch import + sync into IndexedDB.
    - Files: `src/lib/manifests.ts`, `src/components/TrackPackageModal.svelte`

2. **[x] Per-Version Download & Upgrade Adoption Breakdown**
    - Capture per-version download/CDN share during live sync from jsDelivr (`/versions`), NuGet (`versions[].downloads`), Cargo (`version_downloads`), and RubyGems (`versions[].downloads_count`).
    - Display interactive version adoption share bars inside the package detail drawer.
    - Files: `src/lib/types.ts`, `src/lib/registries.ts`, `src/components/PackageDetailDrawer.svelte`

3. **[x] Repository Health, Stars & Release Changelog Enrichment**
    - Query GitHub (`api.github.com`) and GitLab (`gitlab.com/api/v4`) repository metadata & release bodies using tracked repository URLs.
    - Surface stars, forks, open issues, license SPDX, last push date (staleness detection), and release notes in the package drawer, releases view, and comparison benchmarks.
    - Files: `src/lib/types.ts`, `src/lib/registries.ts`, `src/components/PackageDetailDrawer.svelte`, `src/components/CompareView.svelte`

4. **[x] Security Advisories (OSV.dev) & Deprecation / Yanked Warnings**
    - Integrate OSV.dev (`api.osv.dev/v1/query`) vulnerability checks across npm, PyPI, RubyGems, Cargo, Packagist, and NuGet alongside npm deprecation metadata.
    - Surface severity badges, CVE/GHSA links, and fixed-in guidance in the table, overview pulse alerts, package drawer, and compare view.
    - Files: `server.ts`, `src/lib/types.ts`, `src/lib/registries.ts`, `src/components/PackageTable.svelte`, `src/components/PackageDetailDrawer.svelte`, `src/components/CompareView.svelte`

5. **[x] Bundle Footprint & Dependency Count (Bundlephobia)**
    - Fetch minified size, gzipped footprint, dependency count, and ESM side-effect signals from `bundlephobia.com` via the proxy for JS packages.
    - Display footprint stats in the package detail drawer and as an axis/metric in package comparison.
    - Files: `src/lib/types.ts`, `src/lib/registries.ts`, `src/components/PackageDetailDrawer.svelte`, `src/components/CompareView.svelte`

6. **[x] Automated GitLab Scheduled Snapshot Sync + Time-Series Exports**
    - Add headless `scripts/update-snapshot.mjs` to refresh `public/snapshot.json` on GitLab CI schedules without manual export/commits.
    - Add Scheduled Pipeline `.gitlab-ci.yml` template toggle plus Daily Time-Series CSV, Month-on-Month CSV, and Markdown Summary exports.
    - Files: `scripts/update-snapshot.mjs`, `src/lib/utils.ts`, `src/components/GitLabOfflineView.svelte`

7. **[x] Auto-Sync Stale Packages, Pinning & Pulse Alerts**
    - Wire `AppSettings.autoSyncOnline` to an explicit UI toggle that automatically refreshes packages stale >12h on startup when online.
    - Support pinning priority packages to the top of the workspace and displaying an Overview Pulse Digest for CVEs, deprecations, stale repos, and sharp (>30%) volume swings.
    - Files: `src/lib/types.ts`, `src/lib/storage.ts`, `src/App.svelte`, `src/components/PackageTable.svelte`, `src/components/PackageDetailDrawer.svelte`

8. **[x] Flexible Table Windows (`7d/30d/90d`), Ecosystem Filter & Bulk Actions**
    - Add unified Ecosystem filtering in the sidebar alongside Scopes and Channels.
    - Add `7d | 30d | 90d` metric window switching in `PackageTable`, plus multi-row selection for bulk Sync, Compare, Scope assignment, and Removal.
    - Files: `src/App.svelte`, `src/components/PackageTable.svelte`

9. **[x] Command Palette (`Cmd/Ctrl + K`) & Deep-Link URL Routing**
    - Add a keyboard-accessible command palette (`Cmd/Ctrl + K`) for instant navigation, package jump, theme toggling, and live sync triggers.
    - Sync active view, compare ecosystem, and selected package with URL hash history for shareable links and browser back/forward navigation.
    - Files: `src/components/CommandPalette.svelte`, `src/App.svelte`

10. **[x] Package Health Scorecard, Readme Shield Badges & PWA Manifest Update**
    - Compute a transparent 0–100 Package Health Score across Momentum, Activity, Footprint/Docs, and Security pillars.
    - Add a copyable Markdown/SVG shield badge generator in `GitLabOfflineView` and update `vite.config.ts` PWA manifest & caching rules for all 8 ecosystems.
    - Files: `src/lib/utils.ts`, `vite.config.ts`, `src/components/PackageDetailDrawer.svelte`, `src/components/GitLabOfflineView.svelte`, `src/components/CompareView.svelte`

## Backlog

### Large-Scale Architecture (100,000+ Packages)

1. **[x] Server-Side Paginated & Lightweight Summary APIs**
    - Add server-side pagination, search, ecosystem/scope/channel filtering, and sorting on `GET /api/storage/packages` (`limit`, `offset`, `q`, `ecosystem`, `scope`, `channel`, `sort`, `dir`) plus `GET /api/storage/packages/:id` for full on-demand package details.
    - Keep `/api/storage/bootstrap` lean or bounded for large datasets while preserving full IndexedDB compatibility in static PWA mode.

2. **[x] Rate-Limited Sync Queue & Bounded Concurrency**
    - Replace unbounded `Promise.all` sync fan-outs in `src/App.svelte` with a bounded concurrency pool + per-host rate limiter and retry/backoff in `src/lib/registries.ts`.
    - Add a server-side background sync queue (`POST /api/sync/start`, `GET /api/sync/status`, `POST /api/sync/cancel`) for staggered, rate-limited registry syncing with optional `GITHUB_TOKEN` / `GITLAB_TOKEN` support.

3. **[x] Batch / Delta DB Writes**
    - Add chunked/batched upserts (`upsertPackagesBatchInDb` + `POST /api/storage/packages/batch`) instead of `replaceAllPackagesInDb` on bulk syncs so writes stay well under payload limits and avoid full-table rewrites.

4. **[x] PostgreSQL & Large-Dataset Indexing**
    - Add database indexes for `packages`, `history_daily`, and `history_monthly` queries and ensure batched/chunked transactions work cleanly across SQLite, Turso, and PostgreSQL.

### Product & Engineering Maturity (5-Pillar Upgrade)

1. **[x] Repo Pinned-Version Exposure & Outbound Webhook Alerts + Server Scheduler**
    - Record `{ repoName, pinnedVersion, file }` (`usedIn`) from manifest imports to compare pinned vs. latest versions and flag CVE exposure in your repos.
    - Add outbound webhook alerts (`server/alerts.ts`, deduplicated `alert_log`) for CVEs, deprecations, stale repos, and volume swings, plus a built-in server cron scheduler (`server/scheduler.ts`).

2. **[x] Server-Side Search/Filter & `App.svelte` Modularization**
    - Wire debounced server-side search, ecosystem, scope, and channel filtering when `serverPaginated` is active.
    - Extract header/sidebar/sync-state orchestration out of `src/App.svelte`.

3. **[x] Per-Channel Error Diagnostics & Upstream Resilience**
    - Surface explicit per-channel error reasons (`Rate limited (429)`, `Timeout`, `HTTP 5xx`) in `syncErrors` / `syncStatus` instead of silent nulls.

4. **[x] Optional Multi-User RBAC & Session Auth**
    - Add optional `users` table + `admin` / `editor` / `viewer` roles, scrypt password hashing, and HMAC-signed `HttpOnly` session cookies (`server/auth.ts`) while preserving zero-config single-user mode.

5. **[x] Expanded Automated Test Suite**
    - Add unit & HTTP integration tests for `utils.ts`, `manifests.ts`, `server/alerts.ts`, `server/auth.ts`, and `server.ts` routes.

- [x] **trackedpackes** - trackedpackes slide out menu when a package is clicked on needs feature expand full page and revert or close
- [x] **polish and color** - registries table values in packages statistics needs colors assigned that most close matched the package registry
- [x] **sidebar buttons to top bar** - we have 3 buttons in the sidebar i think these can be moved to the top navbar as icons only
- [x] **Exlixar Packages** - Support for elixar packages if packages are a think with elixer
- [x] **linux packages** - flatpack, snap, apt, rpm, arch all popurlar linux packages
- [x] **lets support gitlab and & github packages aswell** - dig into this firgure out if we can built a unufied interface for gitlab & github packages.
- [x] **app layout(width)** - change the app to a full width app allowing the content to take up the avaiable space, allowing large,medium,small screens down to 360 all varients from mobile to deskop to 1440, and 4k app must be polished in all varients as this app will be access via mobile

---

## v0.2.3 Polish & UX Enhancements

1. **[x] Remove Offline Install Button & Move GitLab Pages / Scheduled Sync to Docs**
   - Remove `PWAInstallButton` from the navbar and remove in-app GitLab Pages / Scheduled Sync templates from `GitLabOfflineView.svelte` (keep Exports & Shield Badge Generator).
   - Document offline PWA installation, GitLab Pages deployment, and scheduled snapshot sync (`scripts/update-snapshot.mjs`, `.gitlab-ci.yml`) in `README.md`.
2. **[x] Selectable Auto-Sync Toggle & Interval**
   - Add explicit enable/disable toggle and selectable time interval (`1h`, `6h`, `12h`, `24h`, `48h`, `168h`) in `SettingsPopover.svelte`, syncing both `AppSettings` and `/api/sync/schedule`.
3. **[x] Full Shields.io Badge Generator Configuration**
   - Support `style`, `label`, `color`, `labelColor`, `logo`, and `logoColor` with sensible defaults, live preview, and Markdown/HTML/URL copy.
4. **[x] Release Timeline Markdown Viewer + Changelog, Docs & Registry Links**
   - Render clicked release notes / changelogs as Markdown directly inside the app window (`ReleasesView.svelte` & `PackageDetailDrawer.svelte`).
   - Add icon links for Changelog, Docs/Homepage, GitHub/GitLab repository, and Package Registry page (npm, JSR, PyPI, RubyGems, Cargo, Packagist, NuGet, etc.).
5. **[x] Version Tag Pill in Package Title**
   - Style the package version in titles/headers as a tag-like pill badge.
6. **[x] Curated Color Themes (Dark LED, Tokyo Night, Dracula, Nord, Catppuccin, Gruvbox) & System Scheme Auto-Detection**
   - Support selecting `system` (auto-detecting `prefers-color-scheme`), `light`, `dark`, `dark-led`, `tokyo-night`, `dracula`, `nord`, `catppuccin-mocha`, and `gruvbox-dark` in `SettingsPopover.svelte` with live CSS token switching.

### Future Backlog

- [ ] **Configurable Webhook Event Rules & Dispatching** — Allow users to configure outbound webhook event triggers and criteria (CVE severity, deprecation, stale repo threshold, volume swing %, new releases) for dispatching events.

## Beta Handoff Review

Baseline review scores were 7/10 overall, 8/10 for desktop UI, 5/10 for first run, and 5/10 for confidence in displayed data.

- [x] **Unverified data and releases** — Remove synthetic releases and zero-valued history from package creation and clean up legacy placeholders. Show unknown versions and unchecked advisory results. Identify the exact version queried beside imported dependency constraints.
- [x] **Sync visibility and data availability** — Show pending sync, per-source coverage and failures, last successful data, and retry. Distinguish measured zero, unavailable history, and cached data in package and comparison views.
- [x] **First-run Overview** — Offer Track Package, Import Manifest, and a sample watchlist ahead of charts. Make the primary action visible on mobile. Keep filtered-empty and first-run states distinct.
- [x] **Simpler package lookup** — Focus the package name and place scopes, manual metadata, and channel overrides behind an Advanced control.
- [x] **Repeatable project imports** — Record dependencies shared by multiple projects, update constraints on re-import, and distinguish identities across ecosystems. Filter by project association.
- [x] **Findable and portable exports** — Expose exports beside the package workflows. Offer a shareable package link and portable snapshot, and explain when a recipient needs the underlying data.
- [x] **Build size and handoff verification** — Review the 411 kB gzip entry bundle, split secondary views where useful, and verify onboarding, sync feedback, releases, comparison, and export on desktop and mobile.

The production entry bundle fell from 411 kB to 100 kB gzip. Chart views load separately and the PWA still precaches the chart engine for offline use. Verified 39 tests, lint, server type checking, and the production build. The Chromium walkthrough covered desktop and mobile static use, mocked partial registry failures, and a package snapshot shared between browser profiles. It also verified repeated project imports and project filtering against a local SQLite server.
