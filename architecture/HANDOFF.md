# CLI Agent Handoff Guide

This document provides everything a CLI engineering agent (Claude Code, Codex CLI, Gemini CLI, etc.) needs to inspect, verify, extend, and deploy **PkgPulse** cleanly.

---

## 1. Current State Summary (As of 2026-12-07)

All 10 features in `devtracker.md` plus multi-year telemetry storage and multi-backend persistence are **implemented and passing build/lint checks**:

- **Multi-Ecosystem Telemetry:** Supports 8 ecosystems (`javascript`, `python`, `ruby`, `rust`, `php`, `dotnet`, `chocolatey`, `powershell`) with accurate per-ecosystem capabilities (CDN hits only collected/shown for JavaScript; OSV.dev excludes Chocolatey and PSGallery).
- **Segmented Multi-Year History:** `HOT_WINDOW_DAYS = 365` lives on `PackageRecord.dailySeries`; older daily data and monthly rollups live in `history_daily`, `history_monthly`, and `history_meta`. Supports on-demand historical backfills (`npm` back to `2015-01-10`, `jsDelivr` `?period=all`, `BestGems` back to `2013`).
- **Pluggable Persistence (`server/db.ts` + `src/lib/storage.ts`):**
  - Server mode (`server.ts`): Auto-selects **PostgreSQL** (`DATABASE_URL`), **Turso/libSQL** (`TURSO_DATABASE_URL`), or **Local SQLite** (`./data/pkgpulse.db`, default) via `/api/storage/*`.
  - Static / Offline mode: Automatically falls back to **IndexedDB (`pkgpulse-db` v2)** with `localStorage` fallback and Workbox PWA caching.

---

## 2. Verification & Build Commands

Run these commands from the repository root after making changes:

```bash
# 1. Typecheck frontend + compile-check all Svelte 5 components
npm run lint

# 2. Full Vite production SPA + PWA bundle build
npm run build

# 3. Typecheck server entrypoints (requires --allowImportingTsExtensions because Node 22 ESM imports .ts directly)
npx tsc --ignoreConfig --noEmit --target ES2022 --module ESNext --moduleResolution bundler --types node --esModuleInterop --allowImportingTsExtensions --skipLibCheck server.ts server/db.ts

# 4. Verify Node 22 native TypeScript execution (used by `npm start`)
node -e "import('./server/db.ts').then(() => console.log('OK'))"

# 5. Live server storage health check (when dev/prod server is running on port 3000)
curl -sf http://localhost:3000/api/storage/health
```

---

## 3. Critical Codebase Invariants & Rules

1. **Node 22 Native TypeScript Compatibility (`server.ts`, `server/db.ts`):**
   - `package.json` defines `"start": "node server.ts"` (no build step for the server).
   - Node 22 native type-stripping requires:
     - Explicit `.ts` file extensions on relative server imports (`import { ... } from './server/db.ts'`, `import type { ... } from '../src/lib/types.ts'`).
     - `import type` for all type-only imports.
     - No TypeScript-only runtime syntax such as `enum` or constructor parameter properties (`constructor(private x: string)`).
2. **Static Pages Compatibility (`VITE_BASE`):**
   - Never assume `/api/storage/*` or `/api/proxy` always exists at runtime. Static GitHub/GitLab Pages builds have no backend.
   - Always check `isServerStorageAvailable()` (and verify `content-type` includes `application/json`, because SPA fallbacks return `200 text/html` for unknown routes) before relying on `/api/storage/*`.
   - Always treat `import.meta.env.BASE_URL` carefully when fetching `snapshot.json` or static assets.
3. **Ecosystem Capability Rules (`src/lib/registries.ts`, `src/lib/utils.ts`):**
   - Only `javascript` packages have CDN channels (`jsdelivr`, `umd`) or Bundlephobia metrics.
   - `osv.dev` does NOT index `chocolatey` or `powershell` (`psgallery`).
   - Cumulative-only registries (`dotnet`, `chocolatey`, `powershell`) track total counters + snapshot deltas rather than fake daily curves.
4. **Proxy Allowlist (`server.ts`):**
   - Any new external registry domain queried via `/api/proxy` must be added to `ALLOWED_PROXY_HOSTS` in `server.ts`. Never weaken redirect validation or SSRF checks.
5. **Hot/Cold Storage Contract:**
   - Keep `PackageRecord.dailySeries` capped at `HOT_WINDOW_DAYS` (`365`) when persisting to `packages`. Multi-year points belong exclusively in `history_daily` and `history_monthly`.
6. **Deployment Scope Boundary (Avoid Bloat):**
   - **Supported Targets:** (1) Self-hosted **Node >= 22 / Docker** running `server.ts` (SQLite default, optional Turso/PostgreSQL), and (2) **Static SPA + PWA** (`dist/` on GitHub Pages, GitLab Pages, or static Cloudflare Pages via IndexedDB + `snapshot.json`).
   - **Explicit Non-Goals:** Do **not** introduce parallel edge/serverless backend adapters (Cloudflare Workers/D1, Vercel Edge, Netlify Functions) that duplicate Express routing or database drivers. Keep static SPA hosting working via content-type checks (`!text/html`) on `/api/*`.

---

## 4. Known Technical Debt & Cleanup Candidates

Items an incoming CLI agent should be aware of (none currently break runtime):

1. **Unused React Template Dependencies:** *(Cleaned up — removed `react`, `react-dom`, `@vitejs/plugin-react`, `lucide-react`, `@types/react`, `@types/react-dom`.)*
2. **AI Studio Metadata:** *(Cleaned up — removed `.aistudio/`, `metadata.json`, and `GEMINI_API_KEY` boilerplate.)*
3. **Headless CI Script Scope (`scripts/update-snapshot.mjs`):**
   - `scripts/update-snapshot.mjs` updates `public/snapshot.json` for static Pages pipelines. It does not yet directly push updates to Turso (`TURSO_DATABASE_URL`) or PostgreSQL (`DATABASE_URL`) from CI, nor does `GitLabOfflineView.svelte` generate a GitHub Actions `.github/workflows/pages.yml` snippet yet (currently generates `.gitlab-ci.yml`).
4. **Docker & Kubernetes Deployment:**
   - Added multi-stage `Dockerfile`, `docker-compose.yml` healthcheck, and `k8s/` Kustomize manifests (`deployment.yaml`, `service.yaml`, `pvc.yaml`, `configmap.yaml`, `secret.example.yaml`, `ingress.yaml`).

---

## 5. Recommended Next Milestones for CLI Agent

1. **Add Automated Test Suite (`vitest`):**
   - Unit-test `server/db.ts` (SQLite in temp dir + mock/container Postgres), `src/lib/utils.ts` (`computePackageStats`, `computePackageHealth`, `downsampleDailySeries`), `src/lib/manifests.ts`, and `src/lib/historyArchive.ts`.
2. **Extend CI Automation (`scripts/update-snapshot.mjs` + Docs):**
   - Add an optional `--db` mode to `scripts/update-snapshot.mjs` so scheduled GitHub Actions / GitLab CI jobs can sync directly into Turso or PostgreSQL using `server/db.ts`.
   - Add a `.github/workflows/deploy.yml` tab alongside `.gitlab-ci.yml` in `src/components/GitLabOfflineView.svelte`.
3. **Dependency Hygiene:**
   - Prune unused React packages from `package.json`, add a `"typecheck:server"` npm script, and consider `vitest` + Playwright smoke tests.
4. **PostgreSQL & Turso Live Verification:**
   - If targeting managed Postgres or Turso in production, run an end-to-end integration test with `DATABASE_URL` and `TURSO_DATABASE_URL` set to verify schema creation, `BIGINT` sums, and `upsertPackageArchiveInDb` transactions under those drivers.
5. **Optional Read-Only Turso Mode for Static Pages:**
   - If pure static GitHub/GitLab Pages ever needs shared multi-year read-only cloud history without `server.ts`, support optional `VITE_TURSO_READONLY_URL` + `VITE_TURSO_READONLY_TOKEN` strictly for read-only archive queries.
