 <div align="center">
    <img src="./public/icon.svg" alt="Omniver Logo" width="96" height="96" />
    <h1>Omniver</h1>
    <p><strong>Multi-ecosystem package telemetry, release tracking, security advisory auditing, and multi-year analytics dashboard.</strong></p>

[![License](https://img.shields.io/github/license/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/blob/main/LICENSE)

[![BuildStatus](https://img.shields.io/github/actions/workflow/status/sgkens/omniver/ci.yml?branch=main&style=flat-square&label=build&labelColor=0f172a)](https://github.com/sgkens/omniver/actions/workflows/ci.yml)
[![GitHubRelease](https://img.shields.io/github/v/release/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/releases)
[![GitHub Tags](https://img.shields.io/github/v/tag/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/tags)

[![DockerVersion](https://img.shields.io/docker/v/sgkens/omniver?sort=semver&style=flat-square&label=docker&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)
[![Docker Pulls](https://img.shields.io/docker/pulls/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)

[![Codecov](https://img.shields.io/codecov/c/github/sgkens/omniver?style=flat-square&labelColor=0f172a)](https://codecov.io/gh/sgkens/omniver)

</div>

Omniver tracks download volume, CDN hits, version adoption, repository health, security advisories, and release history across **8 package ecosystems** — running either as a **full-stack self-hosted app** (`server.ts` + SQLite / Turso / PostgreSQL) or as a **zero-backend static PWA** on GitHub Pages / GitLab Pages backed by browser IndexedDB.

---

Omniver was previously named omniver. Existing installs can keep their data files, browser storage, environment variables, and deployment configuration. The source repository and Docker Hub image use their existing addresses.

## Supported Ecosystems & Data Sources

| Ecosystem              | Primary Registry & Stats API                    | Secondary / Enrichment Sources                                | Historical Lookback                                                              |
| :--------------------- | :---------------------------------------------- | :------------------------------------------------------------ | :------------------------------------------------------------------------------- |
| **JavaScript**         | `api.npmjs.org`, `registry.npmjs.org`, `jsr.io` | jsDelivr CDN, UMD/unpkg, Bundlephobia, OSV.dev, GitHub/GitLab | `540d` single-call + on-demand backfill to `2015-01-10` (jsDelivr `?period=all`) |
| **Python**             | `pypi.org`, `pypistats.org`                     | OSV.dev, GitHub/GitLab                                        | Up to ~180 days (PyPIStats API retention)                                        |
| **RubyGems**           | `rubygems.org`, `bestgems.org`                  | Per-version downloads, OSV.dev, GitHub/GitLab                 | Full daily history back to `2013` (BestGems)                                     |
| **Cargo (Rust)**       | `crates.io`                                     | Per-version downloads, OSV.dev, GitHub/GitLab                 | `90d` daily rolling window (Crates.io API limit)                                 |
| **Composer (PHP)**     | `repo.packagist.org`, `packagist.org`           | OSV.dev, GitHub/GitLab                                        | Monthly/total counters + growing daily snapshots                                 |
| **NuGet (.NET)**       | `api.nuget.org`, `azuresearch-usnc.nuget.org`   | Per-version downloads, OSV.dev, GitHub/GitLab                 | Lifetime cumulative + delta tracking over time                                   |
| **Chocolatey**         | `community.chocolatey.org` (OData)              | GitHub/GitLab                                                 | Lifetime cumulative + delta tracking over time                                   |
| **PowerShell Gallery** | `www.powershellgallery.com` (OData)             | GitHub/GitLab                                                 | Lifetime cumulative + delta tracking over time                                   |

---

## Key Features

- **Multi-Channel & Month-on-Month Telemetry:** Daily volume charts (`Area`, `Line`, `Grouped Bar`, `Stacked Bar`), Month-on-Month charts with MoM % delta, and per-channel color coding.
- **Segmented Multi-Year Archive:** Keeps the latest **365 days** hot in active package records for instant UI rendering while archiving older daily rows (`history_daily`) and pre-aggregated monthly rollups (`history_monthly`) for multi-year (`2Y`, `5Y`, `All`) queries without slowing down the dashboard.
- **Same-Ecosystem Package Comparison:** Side-by-side trend comparison, breakdown charts (`Bar`, `Donut`, `Radar`), health scorecard benchmarks, and footprint/advisory diffs.
- **Package Health Scorecard & Pulse Alerts:** Computes a 0–100 score across Momentum, Release/Repo Activity, Footprint & Docs, and Security, plus an Overview Pulse Digest for CVEs, deprecations, stale repos, and sharp volume shifts.
- **Batch Manifest Importer:** Paste or drop `package.json`, `Cargo.toml`, `requirements.txt`, `pyproject.toml`, `Gemfile`, `composer.json`, or `*.csproj` to import and sync dependencies in bulk.
- **App Stats & Fetch Telemetry:** Tracks live site API hit counts, latency per registry provider, and transport mix (Direct CORS vs `/api/proxy` vs fallback relay).
- **Exports, Badges & Static CI Sync:** Exports `snapshot.json`, full multi-year JSON archive bundles, daily/monthly CSVs, Markdown reports, and copyable Shields.io README badges. Includes `scripts/update-snapshot.mjs` for scheduled CI pipelines.

---

## Quick Start

### 1. Install Dependencies

```bash
bun install
```

### 2. Run in Development (`server.ts` + Vite HMR + Local SQLite)

```bash
bun run dev
```

Opens at `http://localhost:3000`. Automatically initializes `./data/omniver.db` (SQLite), mounts `/api/storage/*` persistence routes, and provides `/api/proxy` for CORS-blocked registries (Chocolatey, PSGallery, BestGems, PyPIStats, etc.).

### 3. Production Build & Self-Hosted Start

```bash
bun run build
NODE_ENV=production bun start
```

(`bun start` runs `bun server.ts` natively.)

Or pull/run via Docker Compose (`sgkens/omniver:latest`, persisting SQLite to `./data/omniver.db` by default):

```bash
docker compose up -d --build
```

Or deploy to Kubernetes via Kustomize:

```bash
kubectl apply -k k8s/
```

### 4. Static Build (GitHub Pages / GitLab Pages / Cloudflare Pages)

```bash
VITE_BASE="/<repo-name>/" bun run build
```

Deploy the generated `dist/` folder to GitHub Pages, GitLab Pages (see `.gitlab-ci.yml`), or static Cloudflare Pages (with `VITE_BASE=/`). When no `server.ts` backend is present, Omniver automatically runs in **offline-first browser IndexedDB** mode seeded by `public/snapshot.json` and routes CORS-restricted lookups through public relay fallbacks.

- **Offline PWA Installation:** Omniver ships a Workbox service worker (`vite-plugin-pwa`). In Chrome, Edge, or Safari, use your browser's **Install App / Add to Home Screen** menu to install it as a standalone offline-capable desktop or mobile app.
- **GitLab Pages & Scheduled Snapshot Sync:** `.gitlab-ci.yml` builds and publishes `dist/` to GitLab Pages on pushes to the default branch. Combine it with a GitLab Scheduled Pipeline running `bun scripts/update-snapshot.mjs` (or `node scripts/update-snapshot.mjs`) to refresh `public/snapshot.json` automatically without manual commits.

### 5. Headless Snapshot / Database Refresh (CI / Cron)

```bash
# Static snapshot.json refresh
node scripts/update-snapshot.mjs

# Direct SQLite / Turso / PostgreSQL refresh
node scripts/update-snapshot.mjs --db
```

### 6. CI & DockerHub Release (`.github/workflows/ci.yml`)

- Runs `bun run lint`, `bun run typecheck:server`, `bun test`, and `bun run build` on PRs and pushes.
- Publishes `coverage/lcov.info` to Codecov when the `CODECOV_TOKEN` repository secret is configured.
- Builds multi-arch (`linux/amd64`, `linux/arm64`) images and pushes to **`sgkens/omniver`** on `main` and version tags (`v*.*.*`) when the `DOCKER_API_KEY` repository secret is configured.
- Publishes a GitHub Release with the `dist` archive on version tags (`v*.*.*`).

Refreshes telemetry in `public/snapshot.json` with zero external runtime dependencies.

> **Deployment Scope:** Omniver officially targets **Self-Hosted Bun/Docker (`server.ts`)** and **Static SPA Hosting (`dist/`)**. Edge/serverless worker runtimes (Cloudflare Workers/D1, Vercel Edge, Netlify Functions) are intentionally out of scope to keep the server single-runtime and maintainable.

---

## Persistent Storage Modes

When running via `server.ts`, Omniver auto-detects the persistence driver in this priority order (or via `STORAGE_DRIVER`):

1. **PostgreSQL (`STORAGE_DRIVER=postgres` or `DATABASE_URL=postgresql://...`)** — Recommended for multi-instance deployments, Cloud SQL, Neon, or existing Postgres infrastructure.
2. **Turso / libSQL (`STORAGE_DRIVER=turso` or `TURSO_DATABASE_URL=libsql://...`)** — Recommended for stateless containers / edge-hosted Node servers needing shared remote SQLite.
3. **Local SQLite (`STORAGE_DRIVER=sqlite`, default)** — Zero-config embedded database at `./data/omniver.db` (configurable via `SQLITE_PATH`).
4. **Browser IndexedDB (`STORAGE_DRIVER=disabled` or static Pages build)** — Automatic fallback for static hosting and offline PWA sessions. On first connection to a fresh server DB, existing browser IndexedDB packages and cold archive history migrate automatically.

### Environment Variables

See `.env.example`:

| Variable                     | Purpose                                                                                      | Default                |
| :--------------------------- | :------------------------------------------------------------------------------------------- | :--------------------- |
| `PORT`                       | HTTP server port                                                                             | `3000`                 |
| `STORAGE_DRIVER`             | `auto` \| `sqlite` \| `turso` \| `postgres` \| `disabled`                                    | `auto`                 |
| `SQLITE_PATH`                | Path to local SQLite file (confined to workspace unless `ALLOW_EXTERNAL_SQLITE_PATH` is set) | `./data/omniver.db`    |
| `TURSO_DATABASE_URL`         | Turso / libSQL connection URL (`libsql://...` or `https://...`)                              | —                      |
| `TURSO_AUTH_TOKEN`           | Turso authentication token                                                                   | —                      |
| `DATABASE_URL`               | PostgreSQL connection string (`postgres://...` / `postgresql://...`)                         | —                      |
| `PG_SSL`                     | PostgreSQL SSL toggle (`true` \| `require` \| `false`)                                       | Auto-detected from URL |
| `PG_SSL_REJECT_UNAUTHORIZED` | Set `false` to allow self-signed TLS certificates when `PG_SSL` is enabled                   | `true`                 |
| `omniver_WRITE_TOKEN`        | Optional Bearer token required for `PUT`/`POST`/`DELETE` calls to `/api/storage/*`           | Unset (open)           |
| `omniver_AUTH_ENABLED`       | Set `true` to enforce multi-user RBAC (`admin` \| `editor` \| `viewer`)                      | `false`                |
| `omniver_SESSION_SECRET`     | HMAC secret for signing session cookies                                                      | Random per boot        |
| `omniver_INSECURE_COOKIE`    | Set `1` to allow session cookies over plain HTTP in production                               | `0`                    |
| `AUTO_SYNC_CRON_HOURS`       | Built-in background sync interval in hours (`0` disables)                                    | `0`                    |
| `ALERT_WEBHOOK_URL`          | Slack/Discord/JSON webhook URL for CVE, deprecation, stale & volume swing alerts             | —                      |
| `GITHUB_TOKEN`               | Optional token for higher GitHub API & GitHub Packages rate limits                           | —                      |
| `GITLAB_TOKEN`               | Optional token for private GitLab Package Registry lookups                                   | —                      |

---

## Architecture & Agent Handoff

- **[`architecture/README.md`](./architecture/README.md)** — Full system architecture, chosen tech stack, directory structure, database schema, registry capabilities matrix, and security boundaries.
- **[`architecture/HANDOFF.md`](./architecture/HANDOFF.md)** — CLI coding agent handoff guide with verification commands, invariants, known tech debt, and next recommended milestones.
- **[`devtracker.md`](./devtracker.md)** — Completed feature roadmap tracker.
