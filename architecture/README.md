# PkgPulse Architecture

This document describes PkgPulse's runtime architecture, technology choices, directory layout, persistence schema, registry integration matrix, and security boundaries.

---

## 1. System Overview

PkgPulse is a **hybrid static-capable + full-stack TypeScript application**:

- **Static / Offline Mode (GitHub Pages, GitLab Pages, Installed PWA):**
  Runs purely in the browser from the `dist/` bundle, seeded by `public/snapshot.json`, cached by Workbox (`vite-plugin-pwa`), and persisted locally in **IndexedDB (`pkgpulse-db` v2)**. Direct CORS-enabled APIs (npm, jsDelivr, JSR, Cargo, Packagist, NuGet, GitHub, GitLab, OSV.dev) are queried straight from the browser, with optional public CORS relay fallback for CORS-restricted registries.
- **Full-Stack Server Mode (`server.ts` on Node >= 22):**
  Serves the Vite/static SPA alongside two backend subsystems:
  1. **`/api/proxy`** — Allowlisted HTTPS upstream proxy for CORS-blocked registries (Chocolatey, PowerShell Gallery, BestGems, PyPIStats, Bundlephobia, etc.).
  2. **`/api/storage/*`** — Unified persistence API backed by **Local SQLite** (default), **Turso (libSQL)**, or **PostgreSQL**. Client storage writes through to the server DB while mirroring hot state into IndexedDB for offline resilience.

```
┌──────────────────────────────────────────────────────────────────────┐
│                        Browser (Svelte 5 SPA)                        │
│                                                                      │
│  UI Views (App, TrendChart, MonthlyChart, CompareView, AppStats...)  │
│         │                                │                           │
│         ▼                                ▼                           │
│  src/lib/storage.ts              src/lib/registries.ts               │
│  src/lib/historyArchive.ts       src/lib/apiMetrics.ts               │
│     │                │               │                  │            │
│  (Static/Offline)  (Server Mode)  (CORS OK)        (CORS Blocked)    │
│     ▼                │               ▼                  │            │
│  IndexedDB           │        Upstream Registries       │            │
│  (pkgpulse-db v2)    │                                  │            │
└──────────────────────┼──────────────────────────────────┼────────────┘
                       ▼                                  ▼
┌──────────────────────────────────────────────────────────────────────┐
│                    Node.js / Express (server.ts)                     │
│                                                                      │
│  /api/storage/* ──► server/db.ts (Parameterized Adapter)             │
│                        ├── Local SQLite (@libsql/client file:...)    │
│                        ├── Turso Cloud  (@libsql/client libsql://...)│
│                        └── PostgreSQL   (pg.Pool DATABASE_URL)       │
│                                                                      │
│  /api/proxy     ──► HTTPS Allowlist + Redirect Validator ──► Registries
└──────────────────────────────────────────────────────────────────────┘
```

---

## 2. Chosen Technology Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **UI Framework** | **Svelte 5** (Runes `$state`, `$derived`, `$effect`) | Fine-grained reactivity and minimal runtime bundle size ideal for static Pages + PWA offline caching. |
| **Styling** | **Tailwind CSS v4** (`@tailwindcss/vite`) | Zero-runtime utility CSS with custom dark mode and dynamic CSS accent variables (`--accent-*`). |
| **Charts** | **ApexCharts** | Supports multi-series area/line/bar/stackedBar, donut, and radar views cleanly across light/dark themes. |
| **Build & PWA** | **Vite 8** + **`vite-plugin-pwa`** | Fast bundling, relative `VITE_BASE` support for sub-path Pages hosting, and Workbox service worker caching. |
| **Backend Server** | **Express 4** + **Node 22 native TypeScript (`server.ts`)** | Runs with both `tsx server.ts` (dev) and `node server.ts` (prod) with zero compilation step required for server routes. |
| **SQLite / Turso Driver** | **`@libsql/client`** | Single driver handles both embedded local SQLite (`file:./data/pkgpulse.db`) in WAL mode and remote Turso cloud (`libsql://`). |
| **PostgreSQL Driver** | **`pg`** | Battle-tested connection pooling for managed PostgreSQL (Cloud SQL, Neon, RDS, local Docker Postgres). |
| **Client Offline DB** | **IndexedDB** (`pkgpulse-db` v2) + `localStorage` fallback | Guarantees offline functionality and static GitHub/GitLab Pages persistence without any backend. |
| **Icons** | **`lucide-svelte`** | Tree-shakeable crisp vector icons matching Svelte 5 components. |

---

## 3. Repository Structure

```text
.
├── server.ts                       # Express entrypoint: /api/storage/*, /api/proxy, Vite/static serving
├── server/
│   └── db.ts                       # Unified SQLite / Turso / PostgreSQL adapter & archive rollup logic
├── src/
│   ├── main.ts                     # Svelte mount entry
│   ├── index.css                   # Tailwind v4 setup + theme/accent CSS variables
│   ├── App.svelte                  # Workspace shell, routing, state orchestration, alerts & sync triggers
│   ├── lib/
│   │   ├── types.ts                # Core interfaces (PackageRecord, DailyMetricPoint, Archive, StorageBackendInfo)
│   │   ├── utils.ts                # Stats computation, health scorecard, CSV/MD builders, hot/cold helpers
│   │   ├── storage.ts              # Client StorageDriver bridge (server auto-detect + IDB mirror/fallback)
│   │   ├── historyArchive.ts       # Segmented cold daily + monthly archive read/write/downsample bridge
│   │   ├── registries.ts           # Live sync clients, historical backfillers, version/repo/OSV enrichment
│   │   ├── manifests.ts            # Parsers for package.json, Cargo.toml, pyproject, Gemfile, composer, csproj
│   │   ├── apiMetrics.ts           # Browser-session API hit, status, latency & transport telemetry tracker
│   │   ├── theme.ts                # Light/dark + 6 accent preset CSS custom property applicator
│   │   └── actions.ts              # Svelte DOM actions (scroll-reveal inView observer)
│   └── components/
│       ├── TrendChart.svelte       # Daily telemetry chart (7d..All, area/line/bar/stackedBar, per-channel colors)
│       ├── MonthlyChart.svelte     # Month-on-Month volume & % delta chart (6m..All)
│       ├── PackageTable.svelte     # Filterable, sortable library table with 7d/30d/90d windows & bulk actions
│       ├── PackageDetailDrawer.svelte # Package inspector, version breakdown, CVEs, backfill trigger, manual editor
│       ├── CompareView.svelte      # Same-ecosystem multi-package benchmark & comparison charts
│       ├── ReleasesView.svelte     # Chronological release & changelog feed across tracked packages
│       ├── TrackPackageModal.svelte# Single package add, live search discovery, & batch manifest importer
│       ├── AppStatsView.svelte     # Site API fetch telemetry + Docs & Hosting tab container
│       ├── GitLabOfflineView.svelte# JSON/CSV/MD exports, GitLab CI YAML generator, shield badges & DB docs
│       ├── CommandPalette.svelte   # Cmd/Ctrl+K keyboard navigation & quick actions
│       ├── PkgPulseLogo.svelte     # Custom SVG logo mark
│       └── PWAInstallButton.svelte # Offline/installable PWA prompt trigger
├── scripts/
│   ├── check-svelte.mjs            # Svelte 5 compiler validation for npm run lint
│   └── update-snapshot.mjs         # Zero-dependency Node script for scheduled CI public/snapshot.json sync
├── public/
│   ├── snapshot.json               # Default seed snapshot for fresh installs & static Pages
│   └── icon.svg / pwa-*.png        # PWA & favicon assets
├── architecture/                   # Architecture docs & CLI agent handoff
├── .env.example                    # Environment variable template (server-only DB secrets)
├── .gitlab-ci.yml                  # Default GitLab Pages deployment pipeline
└── vite.config.ts                  # Vite + Svelte + Tailwind + VitePWA configuration
```

---

## 4. Segmented Storage & Archive Schema

To prevent multi-year daily histories (e.g., `10+ years` of npm/BestGems/jsDelivr data = `3,650+ rows/package`) from bloating initial app loads or freezing UI charts, PkgPulse separates **hot working data** from **cold multi-year history**:

1. **Hot Window (`packages` table / IDB `packages` store):**
   - Stores each `PackageRecord` with at most the latest **`HOT_WINDOW_DAYS = 365`** daily points inline in `dailySeries`.
   - Loaded once at startup and kept in reactive Svelte state.
2. **Cold Daily Archive (`history_daily`):**
   - Stores rows older than `365d` keyed by `(package_id, date)` with integer/BIGINT columns for all 11 channels (`npm`, `jsr`, `jsdelivr`, `umd`, `rubygems`, `pypi`, `cargo`, `composer`, `nuget`, `choco`, `psgallery`).
   - Queried on demand only when the user selects `2Y`, `5Y`, `All`, or exports full historical CSV/JSON. Charts automatically bucket/downsample long ranges (`downsampleDailySeries`) for smooth ApexCharts rendering.
3. **Pre-Aggregated Monthly Rollups (`history_monthly`):**
   - Computed transactionally during archive upserts, keyed by `(package_id, month)`.
   - Powers `MonthlyChart` (`24M`, `5Y`, `All`) in `O(months)` instead of scanning thousands of daily rows.
4. **Archive Metadata (`history_meta`):**
   - Tracks `earliest_date`, `latest_date`, `cold_days`, `total_days`, `archived_months`, `npm_created_at`, `npm_backfilled_to`, and `last_archived_at` per package so on-demand backfills know exact coverage boundaries.

### Client-Server Synchronization Flow

1. On startup, `src/lib/storage.ts` calls `GET /api/storage/bootstrap`.
2. **If `server.ts` responds with `health.available === true`:**
   - If the server DB already has data (or `seeded === true`), server records become the source of truth and mirror into IndexedDB.
   - If the server DB is brand new (`!seeded && packages.length === 0`) and local IndexedDB already holds user data, the client automatically runs `POST /api/storage/migrate` to preserve existing tracked packages and cold archive rows in SQLite/Turso/PostgreSQL.
   - Otherwise, the client seeds from `public/snapshot.json` into the server DB.
3. **If `/api/storage/*` is unavailable (GitHub/GitLab Pages) or the user is offline:**
   - All reads/writes operate seamlessly against IndexedDB (`pkgpulse-db` v2) and `localStorage` fallback.

---

## 5. Security & Operational Safeguards

- **Proxy SSRF Protection (`/api/proxy` in `server.ts`):**
  - Strictly enforces `https:` protocol, rejects embedded credentials or non-443 ports, validates hostnames against `ALLOWED_PROXY_HOSTS`, disables automatic redirects (`redirect: 'manual'`), and re-validates every `3xx` `Location` target against the allowlist (max 3 hops, 9.5s timeout).
  - `POST /api/proxy` is additionally restricted to `api.osv.dev`.
- **SQL Injection Prevention (`server/db.ts`):**
  - All SQL statements across `@libsql/client` (SQLite/Turso) and `pg` (PostgreSQL) use parameterized placeholders (`?` translated to `$1, $2, ...` for Postgres).
  - Package IDs, ISO dates (`YYYY-MM-DD`), and ISO months (`YYYY-MM`) are validated before executing queries.
- **Credential Boundaries:**
  - `DATABASE_URL`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SQLITE_PATH`, and `PKGPULSE_WRITE_TOKEN` are read exclusively in server-side `process.env` and never returned in API responses or prefixed with `VITE_`.
- **SQLite File Confinement:**
  - Custom `SQLITE_PATH` values resolve inside `process.cwd()` unless `ALLOW_EXTERNAL_SQLITE_PATH` is explicitly set.
- **Optional Write Protection:**
  - Setting `PKGPULSE_WRITE_TOKEN` enforces `Authorization: Bearer <token>` on all `/api/storage/*` mutating routes (`POST`, `PUT`, `DELETE`).
