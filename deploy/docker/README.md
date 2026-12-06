# Cloudhal in Docker

The official self-host image, `ghcr.io/cloudhal-dev/cloudhal`, built from each release ([RFC-0047](../../docs/rfcs/0047-self-host-on-workerd.md)). It runs the release bundle's site and admin Workers on a pinned workerd, as a cluster instance whose state lives in an S3 store. The guide is [docs/guides/self-host.md](../../docs/guides/self-host.md); this folder holds what it refers to:

- **`Dockerfile`:** two stages. The build stage (`node:24-bookworm-slim`) runs `install.mjs`, which installs `@cloudhal/cli` and workerd and lays out the runtime. The final stage is `debian:bookworm-slim` with that runtime only: the `node` binary, the compiled `selfhost` entry (Node built-ins only), the workerd binary and the bundle. It is about 410 MB on disk and 135 MB to download.
  - On linux-arm64, `workerd-no-tcmalloc` can pin a community build of workerd without tcmalloc, for 39-bit kernels such as Raspberry Pi OS's 4 KiB ones. The build checks its SHA-256, and the entrypoint takes it only where the official binary cannot start.
  - The release bundle lives under `/opt/cloudhal/bundle`. For a release it is downloaded and verified by `cloudhal selfhost fetch`; for edge it comes from `bundle/` (scripts/selfhost-edge-bundle.ts).
  - Runs as non-root with a read-only root, and `/data` and `/tmp` are the only writable paths.
  - Ports 8787 (Studio, the API, `/mcp`), 8788 (the site) and 7000 (the cluster).
- **`workerd/`:** the image's workerd, an npm package of its own. `package.json` pins the version, and `package-lock.json` holds the SHA-512 of every platform's binary, which `npm ci` checks at build. Dependabot bumps both weekly, and `docker.yml` gates the PR on the new binary (ADR-0047). It is separate from the Miniflare pin the test suites use (ADR-0012).
- **`bin/entrypoint`:** `cloudhal-selfhost start` by default; `secrets`, `config`, `check` and `migrate-bucket` are the other `cloudhal-selfhost` commands (`bin/cloudhal-selfhost`). The CLI itself is not in the image. `start` does these steps:
  1. reads the settings (`_FILE` secrets too);
  2. refuses a volume of the Node image;
  3. checks the bundle;
  4. writes the workerd config, prepares the bucket, refuses one that holds cluster records of a workerd before 1.20261202.1 (`own.json`, #414; `migrate-bucket` moves them, or `CLOUDHAL_MIGRATE_BUCKET=1` here), and runs workerd, passing one SIGTERM on;
  5. creates the site under `CLOUDHAL_SITE_ID`.
- **`compose.yml`, `.env.example`, `Caddyfile`:** Cloudhal with SeaweedFS and a one-shot that creates the bucket.
  - With the `caddy` profile, Caddy proxies both hosts with TLS and sets `CF-Connecting-IP`.
  - With the `mail` profile, Mailpit catches every message at http://127.0.0.1:8025. It requires STARTTLS, with a certificate the `mail-tls` one-shot makes once.
  - With the `chrome` profile, a headless Chrome serves `render_page` (`CLOUDHAL_BROWSER_URL=http://chrome:9222`). It publishes no port and shares a network with Cloudhal only.
  - With the `otel` profile, an OpenTelemetry Collector (`otel-collector.yaml`) prints the traces and labels them with the instance and version. Caddy never serves `/api/metrics` publicly.

Build a release:

```bash
docker build --build-arg CLOUDHAL_VERSION=0.11.0 -t cloudhal:local deploy/docker
```

Build this checkout (edge):

```bash
node scripts/pack-packages.ts deploy/docker/tarballs && pnpm --filter @cloudhal/studio build && node scripts/selfhost-edge-bundle.ts deploy/docker/bundle --no-build && docker build -t cloudhal:local deploy/docker
```

`node scripts/docker-smoke.ts --image cloudhal:local` runs what CI runs after every build (`.github/workflows/docker.yml`); `--platform linux/arm64` runs the other architecture where Docker can.

`scripts/failover-smoke.ts` is the cluster failover test (#290): three instances, one killed with SIGKILL while a release is due, then graceful handoffs under load. It runs in CI only and refuses to start anywhere else. So does `scripts/mail-smoke.ts` (#291), which sends an invite and a password reset through Mailpit with STARTTLS and AUTH required, `scripts/render-smoke.ts` (#292), which calls `render_page` through the Chrome sidecar, `scripts/otel-smoke.ts` (#293), which checks spans at the collector and `/api/metrics`, and `scripts/upgrade-smoke.ts` (#414), which starts the previous release on a bucket, then this image on the same bucket: the guard, `migrate-bucket` and the data intact.
