<div align="center">
  <img src="https://bucket.s3.silvercottage.dev/logos/pkgpulse/dist/svg/pkgpulse-original.svg" alt="PkgPulse Logo" width="96" height="96" />
  <h1>PkgPulse (<code>sgkens/pkgpulse</code>)</h1>
  <p><strong>Self-hosted, multi-ecosystem package telemetry, security advisory, and release tracker.</strong></p>

  <p>
    <a href="https://github.com/sgkens/pkgpulse/blob/main/LICENSE"><img src="https://img.shields.io/github/license/sgkens/pkgpulse?style=flat-square" alt="License" /></a>
    <a href="https://github.com/sgkens/pkgpulse/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/sgkens/pkgpulse/ci.yml?branch=main&style=flat-square&label=build" alt="Build Status" /></a>
    <a href="https://codecov.io/gh/sgkens/pkgpulse"><img src="https://img.shields.io/codecov/c/github/sgkens/pkgpulse?style=flat-square" alt="Codecov" /></a>
    <a href="https://github.com/sgkens/pkgpulse/releases"><img src="https://img.shields.io/github/v/release/sgkens/pkgpulse?style=flat-square" alt="GitHub Release" /></a>
    <a href="https://github.com/sgkens/pkgpulse/tags"><img src="https://img.shields.io/github/v/tag/sgkens/pkgpulse?style=flat-square" alt="GitHub Tags" /></a>
    <a href="https://hub.docker.com/r/sgkens/pkgpulse"><img src="https://img.shields.io/docker/v/sgkens/pkgpulse?sort=semver&style=flat-square&label=docker" alt="Docker Version" /></a>
    <a href="https://hub.docker.com/r/sgkens/pkgpulse"><img src="https://img.shields.io/docker/pulls/sgkens/pkgpulse?style=flat-square" alt="Docker Pulls" /></a>
  </p>
</div>

Running on Bun with built-in SQLite persistence (or optional Turso / PostgreSQL) and a server-side `/api/proxy` for CORS-restricted registries.

- **Image:** `sgkens/pkgpulse:latest` (`linux/amd64`, `linux/arm64`)
- **Port:** `3000`
- **Data Volume:** `/app/data` (SQLite database stored at `/app/data/pkgpulse.db` by default)
- **Healthcheck:** `GET /api/storage/health`
- **User:** Non-root `bun` (`uid: 1000`, `gid: 1000`)

---

## Supported Ecosystems & Registries

- **JavaScript:** npm, JSR, jsDelivr, UMD/unpkg, Bundlephobia
- **Python / Ruby / Rust / PHP / .NET:** PyPI, RubyGems, Cargo, Packagist, NuGet
- **Windows / PowerShell:** Chocolatey, PowerShell Gallery
- **Elixir:** Hex.pm
- **Linux:** Flathub (Flatpak), Arch AUR, Snapcraft, Debian/APT, Fedora/RPM
- **Containers & Extensions:** Docker Hub, GitHub Packages, GitLab Package Registry, VS Code Marketplace, Open VSX
- **Security & Repo Health:** OSV.dev advisories, GitHub & GitLab release changelogs

---

## Quick Start

### `docker run`

```bash
docker run -d \
  --name pkgpulse \
  -p 3000:3000 \
  -v pkgpulse_data:/app/data \
  --restart unless-stopped \
  sgkens/pkgpulse:latest
```

Open `http://localhost:3000`.

### `docker compose`

```yaml
services:
  pkgpulse:
    image: sgkens/pkgpulse:latest
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      PORT: 3000
      STORAGE_DRIVER: auto
      SQLITE_PATH: /app/data/pkgpulse.db
    volumes:
      - ./data:/app/data
    healthcheck:
      test: ["CMD", "bun", "-e", "fetch('http://127.0.0.1:3000/api/storage/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    restart: unless-stopped
```

```bash
docker compose up -d
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `STORAGE_DRIVER` | `auto` | `auto`, `sqlite`, `turso`, `postgres`, or `disabled` |
| `SQLITE_PATH` | `/app/data/pkgpulse.db` | Local SQLite file path when using `sqlite` |
| `TURSO_DATABASE_URL` | — | Hosted libSQL / Turso URL |
| `TURSO_AUTH_TOKEN` | — | Turso auth token |
| `DATABASE_URL` | — | PostgreSQL connection string (`postgres://...`) |
| `PG_SSL` | — | Set `true` or `require` for TLS Postgres connections |
| `PKGPULSE_WRITE_TOKEN` | — | Optional Bearer token required for write APIs |
| `PKGPULSE_AUTH_ENABLED` | `false` | Set `true` to enforce multi-user RBAC (`admin`/`editor`/`viewer`) |
| `PKGPULSE_SESSION_SECRET` | random | HMAC secret for signing session cookies |
| `AUTO_SYNC_CRON_HOURS` | `0` | Built-in background sync interval in hours (`0` disables) |
| `ALERT_WEBHOOK_URL` | — | Slack/Discord/JSON webhook URL for CVE, deprecation, stale & swing alerts |
| `GITHUB_TOKEN` | — | Optional token for higher GitHub API & GitHub Packages rate limits |
| `GITLAB_TOKEN` | — | Optional token for private GitLab Package Registry lookups |

---

## Kubernetes

Manifests are available in `k8s/` in the source repository:

```bash
kubectl apply -k k8s/
```
