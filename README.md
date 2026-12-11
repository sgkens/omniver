 <div align="center">
    <img src="./public/icon.svg" alt="Omniver Logo" width="96" height="96" />
    <h1>Omniver</h1>
    <p><strong>Package downloads, releases, and security advisories in one dashboard.</strong></p>

[![License](https://img.shields.io/github/license/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/blob/main/LICENSE)

[![BuildStatus](https://img.shields.io/github/actions/workflow/status/sgkens/omniver/ci.yml?branch=main&style=flat-square&label=build&labelColor=0f172a)](https://github.com/sgkens/omniver/actions/workflows/ci.yml)
[![GitHubRelease](https://img.shields.io/github/v/release/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/releases)
[![GitHub Tags](https://img.shields.io/github/v/tag/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://github.com/sgkens/omniver/tags)

[![DockerVersion](https://img.shields.io/docker/v/sgkens/omniver?sort=semver&style=flat-square&label=docker&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)
[![Docker Pulls](https://img.shields.io/docker/pulls/sgkens/omniver?style=flat-square&labelColor=0f172a&color=3b82f6)](https://hub.docker.com/r/sgkens/omniver)

[![Codecov](https://img.shields.io/codecov/c/github/sgkens/omniver?style=flat-square&labelColor=0f172a)](https://codecov.io/gh/sgkens/omniver)

</div>

Omniver tracks packages across public registries. Use it to compare download trends, follow releases, and check for security advisories. It runs as a server with SQLite, PostgreSQL, or Turso, or as a static web app that stores data in your browser.

## Quick Start

### Docker Compose from Docker Hub

The published image supports Linux AMD64 and ARM64. Save this as `compose.yaml` in a new directory, then run the commands below from that directory.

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

Open [http://localhost:3000](http://localhost:3000). The named volume keeps the SQLite database when you replace the container. To pin a release, replace `latest` with a published version tag. [Docker Hub tags](https://hub.docker.com/r/sgkens/omniver/tags)

### Podman

Podman can pull and run the same Docker Hub image on its own. On macOS or Windows, start your Podman machine first.

```bash
podman run -d --name omniver \
  -p 127.0.0.1:3000:3000 \
  -v omniver_data:/app/data \
  --restart unless-stopped \
  docker.io/sgkens/omniver:latest
```

You can also use the Compose file above with `podman compose up -d` if a Compose provider such as `podman-compose` or `docker-compose` is installed. [Podman Compose documentation](https://docs.podman.io/en/latest/markdown/podman-compose.1.html)

### Run from source

With Git and Bun installed, clone the repository and start the development server.

```bash
git clone https://github.com/sgkens/omniver.git
cd omniver
bun install
bun run dev
```

Open [http://localhost:3000](http://localhost:3000). For a production build, run `bun run build` followed by `NODE_ENV=production bun start`. To build the container from your checkout, run `docker compose up -d --build` from the repository root. This uses the repository's Compose file and stores SQLite data in `./data`.

### Static hosting

```bash
bun install
VITE_BASE=/omniver/ bun run build
```

Publish `dist/` to your static host. Set `VITE_BASE` to the deployed URL path, with a trailing slash. Use `/` for a site at the domain root. Static deployments use browser storage and start with the bundled snapshot. Registry lookups depend on browser access or a public relay. Export a JSON archive before clearing site data or moving to a new domain.

### First use

1. Select **Track Package** to find a package by name, or **Import Manifest** to add dependencies from a project.
2. Open a package to see its available history, releases, and advisories. Registry coverage varies by source.
3. Use **Exports & Badges** to save a snapshot, full archive, CSV, or Markdown report.

## Supported Ecosystems & Data Sources

| Ecosystem | Sources |
| --- | --- |
| JavaScript | npm, JSR, jsDelivr, unpkg |
| Python | PyPI, PyPIStats |
| Ruby | RubyGems, BestGems |
| Rust | crates.io |
| PHP | Packagist |
| .NET | NuGet |
| Windows and PowerShell | Chocolatey, PowerShell Gallery |
| Elixir | Hex |
| Linux | AUR, Flathub, Snap, APT, RPM |
| Packages and containers | GitHub Packages, GitLab Package Registry, Docker Hub |
| Editor extensions | Visual Studio Marketplace, Open VSX |

Repository metadata and release notes are available from GitHub and GitLab. Omniver checks OSV for advisories in supported ecosystems.

## Key Features

- View daily and monthly download trends and compare packages within the same ecosystem.
- Import dependencies from `package.json`, `Cargo.toml`, `requirements.txt`, `pyproject.toml`, `Gemfile`, `composer.json`, `mix.exs`, or `*.csproj`.
- Follow releases, review advisories, and configure webhook alerts for events such as deprecations or sharp changes in download volume.
- Export package data as JSON, CSV, or Markdown. Use a full JSON archive to move tracked packages and their history between installations.

## Persistent Storage Modes

| Mode | Configuration |
| --- | --- |
| SQLite | Default for the server. The container stores data under `/app/data`. |
| PostgreSQL | Set `STORAGE_DRIVER=postgres` and `DATABASE_URL`. |
| Turso | Set `STORAGE_DRIVER=turso`, `TURSO_DATABASE_URL`, and `TURSO_AUTH_TOKEN`. |
| Browser | Static hosting or `STORAGE_DRIVER=disabled`. Data is stored per browser profile and site origin. |

With `STORAGE_DRIVER=auto`, the server checks for PostgreSQL first, then Turso, then uses SQLite. If you set a server write token, enter it in Omniver under **Settings → Server Write Token**. The published-image examples bind to localhost. For remote access, see the [Docker guide](./README-DOCKER.md) for setup, environment variables, and maintenance.

## Snapshot refresh and releases

Run `node scripts/update-snapshot.mjs` before a static build to refresh `public/snapshot.json`. For a direct database refresh from a configured checkout, run `bun scripts/update-snapshot.mjs --db`.

GitHub Actions runs lint, server type checking, tests, and the production build. The release workflow publishes the static bundle and builds Docker Hub images for Linux AMD64 and ARM64. [Releases](https://github.com/sgkens/omniver/releases) · [CI workflow](./.github/workflows/ci.yml)

## Architecture & Agent Handoff

- [Architecture](./architecture/README.md)
- [Maintainer handoff](./architecture/HANDOFF.md)
- [Feature tracker](./devtracker.md)
