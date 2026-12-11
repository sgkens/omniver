# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

<!-- rivet:changelog:start -->

- No release-note commits were found in the selected range.

<!-- rivet:changelog:end -->

## [0.3.0-release]

> 2026-12-11

### Added

- Rebrand as Omniver and improve package tracking. ([0fa5e45](https://github.com/sgkens/omniver/commit/0fa5e456cc023d65fb31444334946fe297c3a634) — @sgkens)
- Add typeflow stats, themes, release markdown viewer, badge config & clean snapshot. ([879a618](https://github.com/sgkens/omniver/commit/879a61881ee4ec89c03039362f0f3f6506a8e8ef) — @sgkens)
- Add full-width app shell, drawer expand, registry colors, and settings popover. ([099b935](https://github.com/sgkens/omniver/commit/099b935db598174fe7f0434aa6a360cf5495d8af) — @sgkens)
- Add Elixir, Linux, GH/GL Packages, Docker Hub, and VS Code/Open VSX. ([8cbe287](https://github.com/sgkens/omniver/commit/8cbe287f5fe2fb2d45565a675fbc9f38c049c5a4) — @sgkens)
- Add webhook alerts, cron scheduler, and optional RBAC auth. ([32446dd](https://github.com/sgkens/omniver/commit/32446dd40661170cbdb15314c6d7096fc111b36f) — @sgkens)

### Changed

- Update changelog and release notes. ([20337f3](https://github.com/sgkens/omniver/commit/20337f3b71e1529ea56e58f8d0fce75494a80dcc) — @sgkens)
- Update release notes. ([f841daa](https://github.com/sgkens/omniver/commit/f841daa3ced852020fd886c979d650727e0aaa32) — @sgkens)
- Remove gitlab ci config file. ([1302043](https://github.com/sgkens/omniver/commit/1302043e0a889cdbedae7ffba051bb23b2eeb7d0) — @sgkens)
- Update changelog. ([4d08aa5](https://github.com/sgkens/omniver/commit/4d08aa587f2cbf960624ac01c90d102a86099743) — @sgkens)
- Add release-notes.md. ([c504a69](https://github.com/sgkens/omniver/commit/c504a69b898e3ee2b14dc9d8695108ffde990582) — @sgkens)
- Sync Postgres, auth, and Bun runtime settings across env, Docker, K8s, and CI. ([052c5cc](https://github.com/sgkens/omniver/commit/052c5cc5080ce7c5fc0c71c411ec307a55491339) — @sgkens)
- V0.2.2 — modularize registries, add JSDoc, expand test coverage & Codecov config. ([8fd9b8a](https://github.com/sgkens/omniver/commit/8fd9b8af73a03a5175b3586898d1148a9fa0db03) — @sgkens)
- Update readme and readme docker with markdown shield.io badges. ([8ccee4a](https://github.com/sgkens/omniver/commit/8ccee4af6ba8af8d29b6fd09793373a1071b2ab7) — @sgkens)
- Add mit license file. ([ea00c4f](https://github.com/sgkens/omniver/commit/ea00c4faf152ca56e2622f9d71da55b0bddf7c01) — @sgkens)
- Update package.json. ([95b3f92](https://github.com/sgkens/omniver/commit/95b3f926052f57801c063210ef093153f71796c8) — @sgkens)
- Add Codecov LCOV coverage publishing. ([a6a1cb4](https://github.com/sgkens/omniver/commit/a6a1cb4e504b21db01188bf4ba015ffff8360e93) — @sgkens)
- Switch server, CI, tests, and Docker image to Bun. ([29fdf00](https://github.com/sgkens/omniver/commit/29fdf007fc13b9a6935032d569c392bacd43804a) — @sgkens)
- Add centered R2 logo and shields.io badges. ([1011428](https://github.com/sgkens/omniver/commit/101142807919973dc9e5f058215f19a01f8c183f) — @sgkens)
- Extract standalone public/pkgpulse.svg asset. ([cec67da](https://github.com/sgkens/omniver/commit/cec67dade4ec80c33d28089b3ab918fcba8b3d36) — @sgkens)
- Add README-DOCKER.md for Docker Hub image. ([488b692](https://github.com/sgkens/omniver/commit/488b692dc1f6225980f935fb55b564c78210624c) — @sgkens)
- Add unit and API integration tests and update devtracker. ([a1dd94c](https://github.com/sgkens/omniver/commit/a1dd94cac486bb9dc5bc06c1075d27668ab584bd) — @sgkens)
- Add modular GitHub Actions DockerHub release pipeline. ([57ba5d8](https://github.com/sgkens/omniver/commit/57ba5d80ca67e2bbf6a815b99bc5218bfa02b936) — @sgkens)
- Initial PkgPulse repo setup with Docker, K8s, and scale architecture. ([b586f35](https://github.com/sgkens/omniver/commit/b586f356274a71d1fddcd37ff8f2f24fc499a674) — @sgkens)

### Fixed

- Use the Omniver image name. ([5500a37](https://github.com/sgkens/omniver/commit/5500a373458c422770b244be53d7b077027cc170) — @sgkens)
- Preserve release markdown, prevent FOUC flash, fix dark theme toggle & full-width exports. ([1ba724e](https://github.com/sgkens/omniver/commit/1ba724efbe1f25e9cd96c96b55210a1958dd12c5) — @sgkens)
- Set GH_REPO for GitHub Release step without checkout. ([4499d1c](https://github.com/sgkens/omniver/commit/4499d1cc324e4b6535abcce410704cda58448926) — @sgkens)
- Run frontend builder stage on BUILDPLATFORM to avoid QEMU timeout. ([82a45cf](https://github.com/sgkens/omniver/commit/82a45cfef3e67b197d1f01db2c3e9e8ab43551c3) — @sgkens)
- Sanitize GITHUB_REF_NAME when packaging dist archive. ([4a2707b](https://github.com/sgkens/omniver/commit/4a2707b48cf9716ada1ee2ce9698a31a0345b42c) — @sgkens)
- Map secrets to env before evaluating in if conditions. ([c35cc56](https://github.com/sgkens/omniver/commit/c35cc562e17eb75b3fdc20e1e828e6307dc4050c) — @sgkens)
