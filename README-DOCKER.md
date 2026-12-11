 <div align="center">
    <img src="https://raw.githubusercontent.com/sgkens/omniver/main/public/icon.svg" alt="Omniver Logo" width="96" height="96" />
    <h1>Omniver</h1>
    <p><strong>Package downloads, releases, and security advisories in one dashboard.</strong></p>

[![License](https://img.shields.io/github/license/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/blob/main/LICENSE)
[![DockerVersion](https://img.shields.io/docker/v/sgkens/omniver?sort=semver&style=flat-square&label=docker&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)
[![Docker Pulls](https://img.shields.io/docker/pulls/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)

</div>

The image runs on Linux AMD64 and ARM64, listens on port `3000`, and runs as the non-root `bun` user (UID/GID `1000`). SQLite data is stored in `/app/data`. [Docker Hub tags](https://hub.docker.com/r/sgkens/omniver/tags) · [Project README](https://github.com/sgkens/omniver#readme)

## Quick Start

### Docker Compose

Save this as `compose.yaml` in a new directory.

```yaml
services:
  omniver:
    image: docker.io/sgkens/omniver:latest
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - omniver_data:/app/data
    restart: unless-stopped

volumes:
  omniver_data:
```

```bash
docker compose pull
docker compose up -d
```

### Docker or Podman

Podman pulls and runs the published image on its own. On macOS or Windows, start your Podman machine first.

```bash
podman run -d --name omniver \
  -p 127.0.0.1:3000:3000 \
  -v omniver_data:/app/data \
  --restart unless-stopped \
  docker.io/sgkens/omniver:latest
```

For Docker, use `docker run` with the same arguments. To use the Compose example with Podman, install a Compose provider such as `podman-compose` or `docker-compose`, then run `podman compose up -d`. [Podman Compose documentation](https://docs.podman.io/en/latest/markdown/podman-compose.1.html)

Open [http://localhost:3000](http://localhost:3000). The examples bind to localhost. If port 3000 is in use, change the host port, for example to `127.0.0.1:3001:3000`, and open the new port. For remote access, serve the app through HTTPS and restrict access before making it reachable.

### Docker Compose with PostgreSQL

To run PostgreSQL alongside Omniver, use this file in a separate directory. Set `POSTGRES_PASSWORD` in a local `.env` file to a strong random password made of hexadecimal characters so it can be inserted into the connection URL. Keep that file private.

```yaml
services:
  postgres:
    image: docker.io/library/postgres:16-alpine
    environment:
      POSTGRES_USER: omniver
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}
      POSTGRES_DB: omniver
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U omniver -d omniver"]
      interval: 10s
      timeout: 5s
      retries: 5
    restart: unless-stopped

  omniver:
    image: docker.io/sgkens/omniver:latest
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - "127.0.0.1:3000:3000"
    environment:
      STORAGE_DRIVER: postgres
      DATABASE_URL: postgresql://omniver:${POSTGRES_PASSWORD}@postgres:5432/omniver
    restart: unless-stopped

volumes:
  pgdata:
```

Run `docker compose up -d` from that directory. For a hosted PostgreSQL database or Turso, use the single-service Compose file with the settings below.

## Environment Variables

For Compose, add settings under the Omniver service's `environment:` or `env_file:`. A Compose project `.env` file supplies values for interpolation. Use `env_file:` to pass a file into the container. For `docker run` or `podman run`, pass settings with `-e` or `--env-file`.

The SQLite default path and `PKGPULSE_` variable names support existing installations. If you set a write token, enter it under **Settings → Server Write Token** in Omniver.

| Variable                     | Default                | Description                                                               |
| :--------------------------- | :--------------------- | :------------------------------------------------------------------------ |
| `PORT`                       | `3000`                 | HTTP server port                                                          |
| `STORAGE_DRIVER`             | `auto`                 | `auto` checks PostgreSQL, then Turso, then uses SQLite                      |
| `SQLITE_PATH`                | `/app/data/pkgpulse.db` | Local SQLite file path when using `sqlite`                               |
| `TURSO_DATABASE_URL`         | —                      | Hosted libSQL / Turso URL                                                 |
| `TURSO_AUTH_TOKEN`           | —                      | Turso auth token                                                          |
| `DATABASE_URL`               | —                      | PostgreSQL connection string (`postgresql://user:pass@host:5432/omniver`) |
| `PG_SSL`                     | —                      | Set `true` or `require` for TLS Postgres connections                      |
| `PG_SSL_REJECT_UNAUTHORIZED` | `true`                 | Set `false` to allow self-signed TLS certificates with `PG_SSL`           |
| `PKGPULSE_WRITE_TOKEN`       | —                      | Optional Bearer token for authorizing writes to `/api/storage/*`          |
| `PKGPULSE_AUTH_ENABLED`      | Enabled if users exist | Set `true` to enable multi-user RBAC (`admin`, `editor`, `viewer`)         |
| `PKGPULSE_SESSION_SECRET`    | random                 | HMAC secret for signing session cookies                                   |
| `PKGPULSE_INSECURE_COOKIE`   | `0`                    | Set `1` to allow session cookies over plain HTTP in production            |
| `AUTO_SYNC_CRON_HOURS`       | `0`                    | Built-in background sync interval in hours (`0` disables)                 |
| `ALERT_WEBHOOK_URL`          | —                      | Slack/Discord/JSON webhook URL for CVE, deprecation, stale & swing alerts |
| `GITHUB_TOKEN`               | —                      | Optional token for higher GitHub API & GitHub Packages rate limits        |
| `GITLAB_TOKEN`               | —                      | Optional token for private GitLab Package Registry lookups                |

## Check status

```bash
docker compose ps
docker compose logs --tail=100 omniver
curl -fsS --retry 20 --retry-delay 1 --retry-all-errors http://localhost:3000/api/storage/health
```

The health request retries while Omniver starts. Check for `"available":true` when using server storage. For a container started with Podman, use `podman ps` and `podman logs omniver`. If SQLite is unavailable with a bind mount, check that the container user can write to the mounted directory. On an SELinux host, a private bind mount can use the `:Z` suffix. [Podman volume mount documentation](https://docs.podman.io/en/latest/markdown/podman-run.1.html#volume-v-source-volume-host-dir-container-dir-options)

## Back up and update

For SQLite, stop Omniver before copying `/app/data`. Choose a new backup directory each time.

```bash
docker compose stop omniver
docker compose cp omniver:/app/data ./omniver-backup
docker compose start omniver
```

With Podman on Linux, stop the container and run `podman volume export --output omniver-data.tar omniver_data`, then restart the container. For PostgreSQL or Turso, use `pg_dump` or your provider's backup tools. A database backup preserves server accounts and settings. Omniver's **Full Archive JSON** export carries tracked packages and history for import into another installation.

To update with Compose, run `docker compose pull` followed by `docker compose up -d`. For `podman run` or `docker run`, pull the new image, stop and remove the old container, then repeat your run command with the same volume and settings. `docker compose down` removes the containers and retains the named volume. To pin a release, replace `latest` with a published version tag. [Docker Hub tags](https://hub.docker.com/r/sgkens/omniver/tags)

## Kubernetes

From the [source repository](https://github.com/sgkens/omniver), review the manifests under `k8s/` for storage, configuration, and service exposure. Apply them with `kubectl apply -k k8s/`.
