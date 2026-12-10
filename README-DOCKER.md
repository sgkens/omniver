 <div align="center">
    <img src="https://raw.githubusercontent.com/sgkens/omniver/main/public/icon.svg" alt="Omniver Logo" width="96" height="96" />
    <h1>Omniver</h1>
    <p><strong>Multi-ecosystem package telemetry, release tracking, security advisory auditing, and multi-year analytics dashboard.</strong></p>

[![License](https://img.shields.io/github/license/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/blob/main/LICENSE)
[![DockerVersion](https://img.shields.io/docker/v/sgkens/omniver?sort=semver&style=flat-square&label=docker&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)
[![Docker Pulls](https://img.shields.io/docker/pulls/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)

</div>

To upgrade a PkgPulse installation, switch the image to `sgkens/omniver` and reuse your existing service names, data volumes, and database path.

Running on Bun with built-in SQLite persistence (or optional Turso / PostgreSQL) and a server-side `/api/proxy` for CORS-restricted registries.

- **Image:** `sgkens/omniver:latest` (`linux/amd64`, `linux/arm64`)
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
  --name omniver \
  -p 3000:3000 \
  -v omniver_data:/app/data \
  --restart unless-stopped \
  sgkens/omniver:latest
```

Open `http://localhost:3000`.

### `docker compose`

```yaml
services:
    omniver:
        image: sgkens/omniver:latest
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
            test:
                [
                    "CMD",
                    "bun",
                    "-e",
                    "fetch('http://127.0.0.1:3000/api/storage/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
                ]
            interval: 30s
            timeout: 5s
            retries: 3
            start_period: 10s
        restart: unless-stopped
```

```bash
docker compose up -d
```

### `docker compose` with PostgreSQL

```yaml
services:
    postgres:
        image: postgres:16-alpine
        environment:
            POSTGRES_USER: omniver
            POSTGRES_PASSWORD: change-me
            POSTGRES_DB: omniver
        volumes:
            - pgdata:/var/lib/postgresql/data
        healthcheck:
            test: ["CMD-SHELL", "pg_isready -U omniver"]
            interval: 10s
            timeout: 5s
            retries: 5
        restart: unless-stopped

    omniver:
        image: sgkens/omniver:latest
        depends_on:
            postgres:
                condition: service_healthy
        ports:
            - "3000:3000"
        environment:
            NODE_ENV: production
            PORT: 3000
            STORAGE_DRIVER: postgres
            DATABASE_URL: postgresql://omniver:change-me@postgres:5432/omniver
            # PG_SSL: "true"                    # enable for hosted Postgres (Neon, RDS, Cloud SQL, etc.)
            # PG_SSL_REJECT_UNAUTHORIZED: "false" # optional for self-signed TLS certificates
        restart: unless-stopped

volumes:
    pgdata:
```

---

## Environment Variables

| Variable                     | Default                | Description                                                               |
| :--------------------------- | :--------------------- | :------------------------------------------------------------------------ |
| `PORT`                       | `3000`                 | HTTP server port                                                          |
| `STORAGE_DRIVER`             | `auto`                 | `auto`, `sqlite`, `turso`, `postgres`, or `disabled`                      |
| `SQLITE_PATH`                | `/app/data/pkgpulse.db` | Local SQLite file path when using `sqlite`                                |
| `TURSO_DATABASE_URL`         | —                      | Hosted libSQL / Turso URL                                                 |
| `TURSO_AUTH_TOKEN`           | —                      | Turso auth token                                                          |
| `DATABASE_URL`               | —                      | PostgreSQL connection string (`postgresql://user:pass@host:5432/omniver`) |
| `PG_SSL`                     | —                      | Set `true` or `require` for TLS Postgres connections                      |
| `PG_SSL_REJECT_UNAUTHORIZED` | `true`                 | Set `false` to allow self-signed TLS certificates with `PG_SSL`           |
| `omniver_WRITE_TOKEN`        | —                      | Optional Bearer token required for write APIs                             |
| `omniver_AUTH_ENABLED`       | `false`                | Set `true` to enforce multi-user RBAC (`admin`/`editor`/`viewer`)         |
| `omniver_SESSION_SECRET`     | random                 | HMAC secret for signing session cookies                                   |
| `omniver_INSECURE_COOKIE`    | `0`                    | Set `1` to allow session cookies over plain HTTP in production            |
| `AUTO_SYNC_CRON_HOURS`       | `0`                    | Built-in background sync interval in hours (`0` disables)                 |
| `ALERT_WEBHOOK_URL`          | —                      | Slack/Discord/JSON webhook URL for CVE, deprecation, stale & swing alerts |
| `GITHUB_TOKEN`               | —                      | Optional token for higher GitHub API & GitHub Packages rate limits        |
| `GITLAB_TOKEN`               | —                      | Optional token for private GitLab Package Registry lookups                |

---

## Kubernetes

Manifests are available in `k8s/` in the source repository:

```bash
kubectl apply -k k8s/
```
