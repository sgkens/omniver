# PkgPulse Feature & Implementation Tracker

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

---

Recommended Scope Boundary (Keep the Repo Lean)

Updated /api/proxy detection to reject text/html SPA fallback responses so static hosts like Cloudflare Pages fall back cleanly to CORS relays, added Dockerfile, docker-compose.yml, and .dockerignore for single-command self-hosting with persistent storage, and recorded the two-target deployment scope boundary in README.md and architecture/HANDOFF.md.

Draw a crisp line so the repo doesn't turn into a matrix of cloud adapters:
Officially Support (2 targets):
Self-Hosted Node / Container (server.ts): Local SQLite by default, optional TURSO_DATABASE_URL or DATABASE_URL (Postgres).
Static SPA + PWA (dist/): IndexedDB + snapshot.json (GitHub/GitLab/Cloudflare static Pages).
Explicit Non-Goal: Edge/serverless runtime adapters (Cloudflare Workers/D1, Vercel Edge, Netlify Functions).
Two Tiny High-ROI Polish Items (Optional)
If you want to button this up cleanly before moving to a CLI agent:
Add the 3-line text/html check in tryLocalProxy (src/lib/registries.ts) so static Cloudflare Pages / Netlify SPAs cleanly fall back to the CORS relay when /api/proxy isn't present.
Document this 2-target scope boundary (plus an optional Dockerfile / docker-compose.yml with a ./data volume) in architecture/HANDOFF.md so future work stays focused on product features instead of deployment sprawl.
