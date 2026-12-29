# Self-host with Docker: a guide for operators

Cloudhal runs on your own servers from one image, `ghcr.io/cloudhal-dev/cloudhal`. Inside it is the release's own code: the same site and admin Workers that run on Cloudflare, signed and checked file by file, on a pinned [workerd](https://github.com/cloudflare/workerd), Cloudflare's open-source Workers runtime ([RFC-0047](../rfcs/0047-self-host-on-workerd.md)). The admin Worker serves Studio, the REST API and the MCP endpoint agents connect to. The site Worker renders the published snapshot on each request, so a publish is live on the next request with no build, as on Cloudflare.

Every installation is a workerd cluster whose state lives in an S3-compatible bucket: the database (workerd's built-in D1), media, the scheduler and the cluster's own records. It can have one instance or several, all with the same settings. The compose file brings its own store, [SeaweedFS](https://github.com/seaweedfs/seaweedfs). The image is built for `linux/amd64` and `linux/arm64` from each release by [`.github/workflows/docker.yml`](https://github.com/cloudhal-dev/cloudhal/blob/main/.github/workflows/docker.yml); its files are in [`deploy/docker/`](https://github.com/cloudhal-dev/cloudhal/tree/main/deploy/docker).

Cloudflare is still the deployment Cloudhal is built for ([quickstart](../start/quickstart.md), [one-click deploy](deploy-button.md)). Self-hosting runs the same code on machines you choose.

## Requirements

- A server with Docker Engine 24 or later and the compose plugin (`docker compose`), 2 GB of memory and a few GB of disk.
- For Studio and the site beyond `localhost`: DNS names pointing at the server, and either the compose file's Caddy (ports 80 and 443 open; it fetches TLS certificates itself) or a reverse proxy of your own.

## Platforms

The image is built for `linux/amd64` and `linux/arm64`; Docker pulls the right one. It runs wherever a Linux container engine runs it: Docker Engine, Docker Desktop on macOS and Windows (whose Linux VM runs the container), Podman, containerd, k3s and other Kubernetes distributions. Each version is about 135 MB to download and 410 MB on disk. A cluster of one with its SeaweedFS uses about 300–400 MB of memory.

| Machine | Status |
| --- | --- |
| x86-64 servers, PCs, NAS boxes and VMs | Supported on any CPU with x86-64-v2 (SSE4.2, POPCNT), which covers Intel and AMD since about 2009 and Atom/Celeron since Silvermont (2013). AVX is not needed. A VM's CPU model must expose v2: in Proxmox or QEMU use `host` or `x86-64-v2-AES`, not the old `kvm64`, which starts workerd with an "illegal instruction" (the image says so). |
| arm64 servers (AWS Graviton, Ampere, Hetzner CAX), Apple Silicon Macs via Docker Desktop | Supported. |
| Raspberry Pi 5 with a 64-bit OS | Expected to work on its default 16 KiB kernel (`kernel_2712.img`; leave out any `kernel=kernel8.img` line in `config.txt`). Its 47-bit address space works with workerd under emulation, and workerd's arm64 binary is aligned for 16 KiB pages. It has not been tested on Pi 5 hardware yet: please report how it goes. |
| Raspberry Pi 4, 3, Zero 2 W with Ubuntu Server (64-bit) | Expected to work: Ubuntu's arm64 kernels have a 48-bit address space. Not yet tested on hardware. |
| Raspberry Pi OS (64-bit) on its 4 KiB kernel (Pi 3/4/Zero 2 W default, `kernel8.img` on a Pi 5) | Not yet. Those kernels have a 39-bit address space, and the official workerd's allocator needs 48 bits ([cloudflare/workerd#5020](https://github.com/cloudflare/workerd/issues/5020)). The image recognises this at start and says so. A community build of workerd without that allocator exists; the image takes it automatically on such kernels once a build of the pinned workerd version is published there and pinned in `deploy/docker/workerd-no-tcmalloc`. |
| 32-bit ARM (Raspberry Pi OS 32-bit, Pi Zero/1/2), RISC-V, ppc64le, s390x, Windows containers | Not supported: workerd has no build for them. Docker answers "no matching manifest". |

`zcat /proc/config.gz | grep ARM64_VA_BITS` on an arm64 host shows its address space (`ARM64_VA_BITS_39=y` is the unsupported case).

## Quick start

```bash
mkdir cloudhal && cd cloudhal
curl -fsSLO https://raw.githubusercontent.com/cloudhal-dev/cloudhal/main/deploy/docker/compose.yml
docker run --rm ghcr.io/cloudhal-dev/cloudhal:latest secrets > .env && chmod 600 .env
docker compose up -d
```

`secrets` prints a fresh `.env` with these values:

- the site's id (`CLOUDHAL_SITE_ID`);
- the cluster key;
- every secret the Workers need;
- credentials for the compose file's SeaweedFS.

Run it once per installation and keep the file. Every instance needs the same values, and `CLOUDHAL_SITE_ID` and `CLOUDHAL_CLUSTER_KEY` must never change once the installation exists. Treat `.env` as private: never commit it.

`docker compose up -d` starts SeaweedFS, then Cloudhal, which creates the bucket:

- Studio answers at http://localhost:8787 and the site at http://localhost:8788.
- The first start runs the database migrations and creates the installation's site, named after `CLOUDHAL_SITE_NAME`, from the blog starter. Nothing is published yet, so the site answers the "coming soon" page with 503 until the first publish.
- The log (`docker compose logs cloudhal`) prints the setup link, `http://localhost:8787/login#setup=<CLOUDHAL_SETUP_TOKEN>`. Put the value of `CLOUDHAL_SETUP_TOKEN` from `.env` in place of the placeholder, open the link and create the Owner account. Without the token, sign-up is refused, so nobody who reaches the port first can claim the installation.

After that, sign-up closes and everyone else joins by invite. Without a mail server, invites and password resets are links that Studio's Team page makes and you pass on yourself. With one, Studio mails them ([mail](#mail)).

Agents connect to the MCP endpoint at `<base URL>/mcp` with an agent key made in Studio, or through OAuth ([connect an agent](../agents/clients.md)).

## Beyond localhost: a public origin

Set `CLOUDHAL_BASE_URL` in `.env` to the origin browsers open Studio at, such as `https://studio.example.com`: a scheme, a host and an optional port, no path. The admin Worker takes its public origin from it, whatever `Host` a request carries:

- sign-in (Better Auth's base URL, which also makes the session cookies `Secure` on `https://`);
- the OAuth issuer remote MCP clients connect to ([MCP OAuth](mcp-oauth.md));
- the links Studio mails or hands out: password resets and invites;
- agents' upload links ([agent uploads](agent-uploads.md)).

The log prints the setup link with it too. Without it, all of these take each request's host, and the start log says so. That is fine while Studio is reachable only from the machine itself, but anyone who reaches the port can send a forged `Host` and get a password reset mailed with a link to their own site. Set it before the port is reachable from other machines.

**The compose file's `caddy` profile** handles TLS for both hosts. Set these in `.env`:

- `CLOUDHAL_BASE_URL` (Studio) and `CLOUDHAL_SITE_URL` (the site), both `https://` origins;
- `CLOUDHAL_BEHIND_PROXY=1`;
- keep `CLOUDHAL_BIND=127.0.0.1`.

Point both names at the server, download the Caddyfile next to `compose.yml`, and start with the profile:

```bash
curl -fsSLO https://raw.githubusercontent.com/cloudhal-dev/cloudhal/main/deploy/docker/Caddyfile
```

```bash
docker compose --profile caddy up -d
```

**With a reverse proxy of your own** (nginx, Traefik, a load balancer):

- Proxy the Studio host to port 8787 and the site host to 8788.
- Set `CLOUDHAL_BEHIND_PROXY=1` and `CLOUDHAL_BASE_URL`.
- Send `X-Forwarded-Proto`, and append the client's address to `X-Forwarded-For`. Most proxies do both by default.

The Workers count rate limits by `CF-Connecting-IP`, as on Cloudflare. The image always removes the `CF-Connecting-IP` a request brings. With `CLOUDHAL_BEHIND_PROXY=1`, it sets the header to the last `X-Forwarded-For` hop, which is the address your proxy appended. The proxy must therefore append that hop and never pass on only what the client sent. Without the setting, rate limits share one bucket per path. Only set it when the proxy is the only way in.

For nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    # Build chat streams server-sent events
    proxy_buffering off;
}
```

## Environment

| Variable | What it does |
| --- | --- |
| `CLOUDHAL_SITE_ID` | The installation's site, from `secrets`. Never change it. |
| `CLOUDHAL_CLUSTER_KEY` | At least 32 random bytes, the same on every instance. It authenticates instances to each other and grants full control of them: keep it secret. |
| `BETTER_AUTH_SECRET`, `MCP_STATE_KEY`, `CLOUDHAL_PREVIEW_SECRET`, `CLOUDHAL_PURGE_TOKEN`, `CLOUDHAL_DEPLOY_TOKEN`, `CLOUDHAL_SETUP_TOKEN`, `CLOUDHAL_COMMENTS_KEY` | The Workers' secrets, from `secrets`. Each may instead be read from a file named by `<NAME>_FILE` (Docker and Kubernetes secrets). |
| `CLOUDHAL_S3_ENDPOINT`, `CLOUDHAL_S3_BUCKET`, `CLOUDHAL_S3_PREFIX`, `CLOUDHAL_S3_REGION` | The S3 store. The compose file defaults to its SeaweedFS and the bucket `cloudhal`. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The store's credentials (`_FILE` works too). |
| `CLOUDHAL_MIGRATE_BUCKET` | `1`: `start` moves the cluster's records to the current workerd's layout before the guard, for Swarm and Kubernetes ([upgrades](#upgrades)). Run one instance with it after a full stop, then remove it. |
| `CLOUDHAL_BUCKET_GUARD` | `off` skips the check at each start that refuses a bucket written by a workerd before 1.20261202.1 ([upgrades](#upgrades)). Set it only for a bucket that is new or migrated, and only when the guard cannot list the bucket (credentials without static keys). An unmigrated bucket would start on an empty database. |
| `CLOUDHAL_CLUSTER_ADVERTISE` | The private `host:port` other instances reach this one at; the compose file sets `cloudhal:7000`. |
| `CLOUDHAL_BASE_URL`, `CLOUDHAL_BEHIND_PROXY` | As above. `CLOUDHAL_BASE_URL` is Studio's public origin for sign-in, the OAuth issuer and mailed links ([a public origin](#beyond-localhost-a-public-origin)). |
| `CLOUDHAL_PASSKEYS` | `off` turns Studio passkeys off. Otherwise they work only with `CLOUDHAL_BASE_URL`, an `https://` origin (or `http://localhost`), and belong to its host (RFC-0060). Before you turn them off or change that host, send a password reset link to every member without a password (Studio, Team; they are marked "Passkey only"): their passkeys stop working. The start warns when these settings lock members out. |
| `CLOUDHAL_SITE_NAME` | The name of the site the first start creates. |
| `CLOUDHAL_AUTOMATIONS` | `off` turns scheduled automations off. |
| `CLOUDHAL_PREVIEW_SECRET` | Also signs the image URLs of Studio's previews (`/api/sites/<site>/preview-media/…`, valid 6 to 12 hours), which Studio serves itself because the site's `/media/…` lives on another host. Unset, a key derived from `BETTER_AUTH_SECRET` signs them. Rotating either only makes open previews reload their images. |
| `CLOUDHAL_UPLOAD_SECRET` | Optional, at least 32 characters (`_FILE` works too): signs agents' upload links ([agent uploads](agent-uploads.md)). Unset, the preview secret signs them. |
| `CLOUDHAL_FORMS_KEY` | Optional, at least 32 characters (`_FILE` works too): reader forms (RFC-0057): proof of work, the sealed destination secrets and the rate-limit key. Unset, reader forms stay off; `selfhost secrets` generates one. |
| `CLOUDHAL_FORMS_KEY_PREVIOUS`, `CLOUDHAL_FORMS_KEY_VERSION` | Only while rotating the forms key ([rotating the key](forms.md#rotating-the-key)): the old key (`_FILE` works too) and the new key's version, 2 or more. |
| `CLOUDHAL_FORMS_MAIL_TO` | The only addresses reader forms may mail, comma-separated, at most 50 ([form mail](#form-mail)). Recommended. |
| `CLOUDHAL_FORMS_NEWSLETTER` | `true`: newsletter Forms mail their confirmation link to the address the reader typed ([form mail](#form-mail)). |
| `CLOUDHAL_AGENT_UPLOADS`, `CLOUDHAL_AGENT_UPLOAD_BYTES` | `off` turns agents' upload links off; a cap per file in bytes (default 25 MB, at most 100 MB). |
| `CLOUDHAL_WEBMCP` | `on` or `off`: whether sites without their own setting offer their Forms and search to browser agents as WebMCP tools ([sites and browser agents](../agents/sites-and-browser-agents.md)), as `cloudhal.json` `agents.webmcp` does on Cloudflare. Unset, off. A site's own setting in Studio always wins. |
| `CLOUDHAL_ORIGIN_TRIAL` | Optional: a Chrome origin-trial token for WebMCP, or a JSON object from hostname to token, as `cloudhal.json` `agents.originTrialToken` takes it. The site's pages draw it in their head. |
| `CLOUDHAL_CATALOG_UNKNOWN` | `keep`: writes that add a component name the site does not know keep it and report it instead of the 422 `unknown_component` ([upgrading](../start/upgrading.md#upgrade-a-project)). Until the next minor release. |
| `CLOUDHAL_GC` | The retention sweep (RFC-0059 3a-C), run by the admin Worker every five minutes, one site at a time: `on`, `report` (count what would go, delete nothing) or `off` for every phase, or per phase as `packs:on,bodies:report` (phases `buckets`, `packs`, `bundles`, `bodies`, `media`). Unset: `report` for bodies, `on` for the rest. An unknown phase or value stops the start with a message. `cloudhal gc --remote` runs a pass now; `GET /api/admin/gc` shows the last reports. Media is collected only on a site whose snapshots' media are all recorded: a report that says `legacy_snapshots`, `invalid_snapshots` or `bucket_blobs_pending` keeps every media file. The first and last clear as the backfill jobs run; `invalid_snapshots` means a snapshot row the backfill could not read, and that site's media is kept until the row is gone. Bodies written before 0.18 sit under a shared key the sweep never touches; `cloudhal gc --move-bodies --remote` copies a site's under its own key (resumable, deletes nothing). |
| `CLOUDHAL_DIRTY_SET` | **Experimental, off by default.** `on`: an agent's save makes its snapshot from the content that changed, instead of reading every node of the site ([RFC-0059](../rfcs/0059-snapshot-trees-and-retention.md)). The snapshots are the same; a save on a large site reads far fewer rows. It can be turned on and off at any time. Any other value than `on` or `off` stops the start with a message. On Cloudflare it is a secret of the admin Worker, which `deploy` keeps (`npx wrangler secret put CLOUDHAL_DIRTY_SET --name <name>-admin`); `cloudhal studio`, `dev` and `mcp` read it from their environment. |
| `CLOUDHAL_SMTP_URL` | The SMTP server for invites and password resets ([mail](#mail)): `smtp://user:password@host:587` (STARTTLS) or `smtps://…:465`. `_FILE` works too. Unset, mail is off. |
| `CLOUDHAL_MAIL_FROM`, `CLOUDHAL_MAIL_FROM_NAME` | The one sender address mail goes out from, and its display name. The address is required with `CLOUDHAL_SMTP_URL`. |
| `CLOUDHAL_SMTP_CA_FILE` | PEM certificates to trust besides the browser CAs, for a relay with a private CA. |
| `CLOUDHAL_BROWSER_URL` | Chrome's DevTools port for `render_page` ([screenshots](#screenshots-for-agents)), such as `http://chrome:9222`. Unset, the tool reports itself unavailable. |
| `CLOUDHAL_RENDER_ORIGIN` | Where that Chrome reaches the site, the same on every instance. Default: `http://cloudhal:<site port>`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | Traces of every Worker invocation to an OTLP/HTTP collector (`http://` or `https://`, no path), and a backend's own headers (`name=value,…`, `_FILE` too) ([observability](#observability)). |
| `CLOUDHAL_METRICS_TOKEN` | Turns `GET /api/metrics` (Prometheus text) on for whoever holds it; 32 characters or more, `_FILE` too. |
| `CLOUDHAL_BIND`, `CLOUDHAL_PORT`, `CLOUDHAL_SITE_PORT` | Compose only: the host address and ports for Studio (8787) and the site (8788). |

`docker compose exec cloudhal cloudhal-selfhost config` prints the workerd config the instance runs. Its output contains the cluster key, so do not share it.

## The store

The R2 binding and the cluster's bucket always go to an S3-compatible store. workerd's local test store is never used. The store must enforce conditional writes (`If-None-Match: *` and `If-Match` on PUT), because instances claim objects with them. workerd refuses a store that ignores them when an instance joins.

- **SeaweedFS** (Apache-2.0), in the compose file, is the default.
- **RustFS** (Apache-2.0) also passes the conformance checks.
- **Supported external stores:** AWS S3, Google Cloud Storage (its XML API) and Cloudflare R2. Set `CLOUDHAL_S3_ENDPOINT`, the bucket and the credentials, and stop the compose file's `seaweedfs` service. Cloudhal creates the bucket when it is missing (HEAD first, so credentials without CreateBucket work on an existing one; `CLOUDHAL_S3_CREATE_BUCKET=off` skips it).
- **Not supported:** MinIO's community edition (archived, no security fixes) and Garage (no conditional writes).

`node scripts/store-conformance.ts --endpoint <url> --bucket <b> --key <k> --secret <s>` checks a store before you rely on it:

- that `If-None-Match: *` is atomic under concurrency, and `If-Match` works;
- multipart uploads above 8 MiB;
- ListObjectsV2 paging;
- the lifecycle rule.

CI runs it against SeaweedFS and RustFS.

**Lifecycle rules.** At each start the image adds two lifecycle rules to the bucket when they are missing:

- `cloudhal-abort-incomplete-multipart` aborts incomplete multipart uploads after a day. Without it, an upload that is cut off keeps its parts forever. A rule of your own that aborts uploads counts too.
- `cloudhal-bundles` expires snapshot bundles (`<prefix>cluster/v1/services/blobs/media/bundles/`) after 30 days, as `cloudhal deploy` does on Cloudflare. Bundles are a cache: the site writes a missing one again on its next load.

Writing a lifecycle configuration replaces the whole configuration, so the image reads the bucket's rules and sends them back with its own added; it never removes or changes a rule. A store that refuses a rule (GCS's XML API uses another format) gets a warning in the log, never a failed start. Some stores keep a rule without acting on it, such as SeaweedFS without its admin's lifecycle worker. The retention sweep (`CLOUDHAL_GC`, bundles `on` by default) deletes bundles older than 30 days in any case; where the rule works, it finds none. The rules need `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Set `CLOUDHAL_S3_LIFECYCLE=off` to skip them and manage the bucket yourself.

## Several instances

Instances with the same `.env` and store form one installation. Each Durable Object, including the database, runs on one instance at a time, and any instance routes requests to it. A load balancer in front can send both hosts to any instance.

- **Network:** the cluster port 7000 must be reachable between instances only, on a private network. Instances authenticate each other with the cluster key, but their traffic is not encrypted, so use a VPC, WireGuard, Tailscale or Docker Swarm's `encrypted` overlay.
- **Stopping:** on SIGTERM an instance hands its objects to the others and exits within 8 s. `stop_grace_period: 15s` in the compose file allows for that. A database read that was on its way to the stopping instance is retried on the new owner, so pages and Studio keep answering. A content write caught in that moment (a save, a publish, a scheduled release) reads back whether it applied and, if not, runs once more, so it is never lost or applied twice. Other writes caught then, such as an audit row or a sign-in, fail once and are repeated by the person or agent.
- **A killed instance:** its objects move once its lease expires, about 20 s later. Until then, requests that need one of its objects (the database among them) fail, so run at least two instances behind a readiness-aware load balancer.
- **Readiness:** use `GET /ready` on port 7000 as the readiness probe of a rolling restart.

CI checks this with every image ([`scripts/failover-smoke.ts`](https://github.com/cloudhal-dev/cloudhal/blob/main/scripts/failover-smoke.ts)): three instances on SeaweedFS, one killed with SIGKILL shortly before a scheduled release is due. The other two must serve the site and Studio again within 60 s with the published content intact, and the release must run exactly once. Then two instances in turn stop gracefully while the others take a steady load, and not one request may fail.

The cluster runs on workerd's experimental cluster mode, so treat several instances as a preview until workerd documents it.

### Docker Swarm and Kubernetes

- **Docker Swarm:** [`deploy/swarm/`](https://github.com/cloudhal-dev/cloudhal/tree/main/deploy/swarm) has a stack file with these parts:
  - every secret as a Docker secret (`create-secrets.sh` reads the image's `secrets`);
  - two or more replicas behind the routing mesh, each advertising its address on the stack's encrypted overlay (`CLOUDHAL_CLUSTER_ADVERTISE=auto:<cidr>`);
  - a volume per task slot, and `start-first` rolling updates;
  - SeaweedFS pinned to a labelled node.

  The routing mesh publishes IPv4 only. On the node itself, open `http://127.0.0.1:8787`, not `http://localhost:8787`: on hosts where `localhost` resolves to `::1` first, the connection is accepted and never answered.
- **Kubernetes:** the Helm chart in [`deploy/helm/cloudhal`](https://github.com/cloudhal-dev/cloudhal/tree/main/deploy/helm/cloudhal) is published with each release as `oci://ghcr.io/cloudhal-dev/charts/cloudhal`. It has these parts:
  - a StatefulSet whose pods advertise `<pod>.<release>-peers` through a headless Service;
  - readiness on `/ready`, and a NetworkPolicy that admits the cluster port from the release's own pods only;
  - a PodDisruptionBudget;
  - an Ingress or Gateway API routes;
  - a Secret generated once and kept, and optionally SeaweedFS in the release.

- **Kubernetes without Helm:** [`deploy/kustomize/`](https://github.com/cloudhal-dev/cloudhal/tree/main/deploy/kustomize) has the chart's defaults rendered as a kustomize base, with the Secret from a `secretGenerator`.

`scripts/swarm-smoke.sh` and `scripts/helm-smoke.sh` (kind) run both recipes in CI with every image. Each smoke test covers a publish that is live on the next request and a rolling update while the site is polled.

## Mail

Set `CLOUDHAL_SMTP_URL` and `CLOUDHAL_MAIL_FROM`, and Studio mails invites and password-reset links. Without them it makes links you pass on yourself, as before.

```bash
CLOUDHAL_SMTP_URL=smtp://user:password@smtp.example.com:587
CLOUDHAL_MAIL_FROM=cloudhal@example.com
```

- **Encrypted only.** `smtp://` means STARTTLS: a server that does not offer it is refused before anything is sent, credentials included. `smtps://` means TLS from the first byte. Certificates are checked against the browser CAs, plus those in `CLOUDHAL_SMTP_CA_FILE`.
- **Bounded.** Each reply has 10 s and each attempt 20 s. A refused connection, a timeout or a 4xx answer is tried twice more, after 1 s and 3 s. A 5xx answer (bad credentials, an unknown recipient) is final, and Studio shows its code.
- **Logs** carry one line per attempt: the recipient's domain, the server and the outcome. They never carry the message, its links or the credentials.
- **The sender** is a small Worker in the image, behind the same `EMAIL` binding the admin Worker uses on Cloudflare. It may send only from `CLOUDHAL_MAIL_FROM`, and it is the only Worker that opens connections of its own.

**Trying it out:** the compose file's `mail` profile runs [Mailpit](https://mailpit.axllent.org), which catches every message and sends nothing on. Its web UI is at http://127.0.0.1:8025. Add these to `.env`:

```bash
CLOUDHAL_SMTP_URL=smtp://cloudhal:mailpit@mailpit:1025
CLOUDHAL_SMTP_CA_FILE=/run/cloudhal-mail/cert.pem
CLOUDHAL_MAIL_FROM=cloudhal@example.com
```

```bash
docker compose --profile mail up -d
```

CI sends an invite and a password reset through Mailpit with every image, with STARTTLS and SMTP AUTH required ([`scripts/mail-smoke.ts`](https://github.com/cloudhal-dev/cloudhal/blob/main/scripts/mail-smoke.ts)).

### Form mail

With mail on, reader forms' mailbox destinations ([reader forms](forms.md)) go out through the same sender, from `CLOUDHAL_MAIL_FROM`. The site Worker gets the `FORMS_EMAIL` binding that `cloudhal.json` `forms.mailFrom` gives it on Cloudflare. Each message carries the post as text, with the JSON document attached (`multipart/mixed`, base64), and `Reply-To` only where the destination opted in.

```bash
CLOUDHAL_FORMS_MAIL_TO=owner@example.com,team@example.com
CLOUDHAL_FORMS_NEWSLETTER=true
```

- `CLOUDHAL_FORMS_MAIL_TO` limits form mail to these recipients, as `forms.mailTo` does on Cloudflare. Without it, form mail reaches any address a person entered as a destination in Studio. It never reaches an address from a form.
- `CLOUDHAL_FORMS_NEWSLETTER=true` adds `FORMS_CONFIRM_EMAIL`, which mails a newsletter signup's confirmation link to the address the reader typed. Without it, newsletter Forms answer `503` and send nothing.

Both need `CLOUDHAL_SMTP_URL`. Forms themselves need `CLOUDHAL_FORMS_KEY`.

## Screenshots for agents

`render_page` lets an agent look at the page it built: screenshots at several widths and automatic checks. It needs a browser, and the image carries none. Point `CLOUDHAL_BROWSER_URL` at a headless Chrome's DevTools port, and the admin Worker drives it, as Cloudflare's Browser Rendering does on Cloudflare.

- **Reachable from the instances only.** The DevTools port lets anyone who reaches it drive the browser, so never publish it. The compose file's `chrome` profile publishes no port and puts the browser on a network of its own, shared with Cloudhal and nothing else, so it cannot reach the store. The Helm chart adds a NetworkPolicy that admits only the release's instances.
- **One browser context per render**, closed after it. The browser itself is shared and stays up.
- **Only the page's own preview.** The browser opens nothing but the page's signed preview link, at `CLOUDHAL_RENDER_ORIGIN` (default `http://cloudhal:8788`, the compose and Swarm service name). That works for a site without a domain too.

```bash
CLOUDHAL_BROWSER_URL=http://chrome:9222
```

```bash
docker compose --profile chrome up -d
```

On Kubernetes, set `chrome.enabled=true` (or `chrome.url` for a browser of your own). Swarm's README shows the service to add. CI calls `render_page` through the sidecar with every image ([`scripts/render-smoke.ts`](https://github.com/cloudhal-dev/cloudhal/blob/main/scripts/render-smoke.ts)).

## Observability

Logs are JSON lines on stdout, as before. Traces and metrics are both optional.

**Traces.** Set `OTEL_EXPORTER_OTLP_ENDPOINT` to an OTLP/HTTP collector, and workerd exports a span for every Worker invocation, subrequest and binding operation.
- **Resource attributes.** `service.name` is the Worker (`admin`, `site`, `d1`, `r2`, …). Each export also carries `x-cloudhal-instance` (the instance's advertise name) and `x-cloudhal-version` headers. A collector turns them into `service.instance.id` and `service.version`, as [`otel-collector.yaml`](https://github.com/cloudhal-dev/cloudhal/blob/main/deploy/docker/otel-collector.yaml) does with `include_metadata` and the resource processor's `from_context`.
- **Backend headers.** `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's own headers, such as an API key. They are part of the generated config, so keep `cloudhal-selfhost config` output private.
- **No path.** workerd always posts to `/v1/traces`, so for a backend with a path prefix, send to a collector first.

The compose file's `otel` profile runs that collector with a debug exporter: `docker compose logs otel-collector` shows the spans. Download `otel-collector.yaml` next to `compose.yml`, add an exporter for your backend (Jaeger, Tempo, Honeycomb, Grafana Cloud; the file names a few), set `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`, and start the profile:

```bash
curl -fsSLO https://raw.githubusercontent.com/cloudhal-dev/cloudhal/main/deploy/docker/otel-collector.yaml
```

```bash
docker compose --profile otel up -d
```

**Metrics.** Set `CLOUDHAL_METRICS_TOKEN` (`openssl rand -hex 32`), and `GET /api/metrics` on Studio's port answers whoever sends `Authorization: Bearer <token>`, in Prometheus text format. It covers:
- requests and their durations, of the admin and site Workers, by area and status class;
- publish durations (`cloudhal_publish_duration_seconds`);
- the scheduler's lag, its last tick and whether it is healthy;
- failed database and media operations (`cloudhal_store_errors_total`);
- snapshots that met another one of their site (`cloudhal_snapshot_contention_total`): `retries` and `merged` are normal when many agents save at once. `unguarded` counts saves that could not get in line for two seconds; the next snapshot puts the history right, but a number that keeps growing means the database is too slow for the load;
- with `CLOUDHAL_DIRTY_SET=on`, how each snapshot read the site (`cloudhal_snapshot_reads_total`): `patched` read only what changed. Every other value is the reason every node was read, for example `asked` for a publish or a person's snapshot, and `whole_site` for an hour after a deploy. If `patched` stays at 0 while agents save, the switch does nothing for you.
- the daily check of each site's newest snapshot (`cloudhal_snapshot_checks_total`): it compares the snapshot with the site's content. `same` and `skipped` are normal. `drift` is a snapshot that did not match; the check takes a new one, "Daily check", that does, and logs what was wrong. After a rolling upgrade that can be a page the older instance deleted. At any other time, please report it. `unreadable` and `failed` leave their reason in the log.

The numbers are the instance's own, from its start, so scrape every instance directly (`cloudhal:8787` in compose, each pod or task), never through the proxy. The compose file's Caddy answers 404 for `/api/metrics` on the public host. Without the token, the route answers 404.

```yaml
scrape_configs:
  - job_name: cloudhal
    metrics_path: /api/metrics
    authorization: { credentials_file: /etc/prometheus/cloudhal-metrics-token }
    static_configs: [{ targets: ["cloudhal:8787"] }]
```

CI checks both with every image ([`scripts/otel-smoke.ts`](https://github.com/cloudhal-dev/cloudhal/blob/main/scripts/otel-smoke.ts)): spans of both Workers reach the collector with the instance and the version, and `/api/metrics` answers its token holder and nobody else.

## Old snapshots of agents' edits

Agents' changes are saved in snapshots as they work, so a busy site gathers thousands. A site can **squash** the old ones (RFC-0059 §4.4). It is off by default, and set per site. Only a person who may change the site's settings can switch it on; an agent cannot. This works the same on Cloudflare and in `cloudhal studio`.

In Studio, open **Site settings › Snapshot history**, switch on **Fold old snapshots of agents' edits** and choose the number of days (Studio suggests 30). Studio calls it folding. It asks before you switch it on and before you lower the days, because more snapshots then lose their content. You need to be an Administrator or the Owner.

The same setting over the API:

```json
{ "history": { "squash": { "after": "P30D" } } }
```

Send it as part of the site in `PUT /api/sites/:siteId`, signed in as an Administrator or the Owner. `after` is a number of days, `P1D` to `P999D`. Remove `squash` to stop; what was folded stays folded.

- **What folds:** the automatic snapshots of one agent's session, or of one run, once they are older than `after`. They fold into the last one of that session. A folded snapshot stays in the history with its date and author, and says where it went (`squashedInto`; in Studio a **Folded** badge and a link). Its content cannot be brought back.
- **What never folds:** a snapshot that was ever live, one a person took or named, an import, a rollback, a scheduled publish, any snapshot an approval or a release names, and one that holds the changes of several authors or that several runs took part in. Snapshots from before the upgrade to this version, and imported ones, never fold either.
- **What you can still do:** open and restore every version in a page's or an article's own history. A rollback to a folded snapshot asks first, and then goes to the one it was folded into.
- **What it frees:** the records that list each snapshot's content, and rendered packs and media that only folded snapshots used. The texts themselves stay, because the history of each page still lists them. The [sweep](#environment) (`CLOUDHAL_GC`) does the deleting, a day or more later.
- **Exports** leave folded snapshots out.
- **Do not go back to an older version** once snapshots have folded: it would read a folded snapshot as an empty site, and a rollback to one would publish that.

## Upgrades

The image carries the same version as the npm packages and the release bundle. Tags are `X.Y.Z`, `X.Y` and `latest`; in production, pin `X.Y` (`CLOUDHAL_TAG=0.11`).

```bash
docker compose pull && docker compose up -d
```

Database migrations run when the admin Worker starts. With several instances, restart them one at a time, except when upgrading from 0.13 or older (below).

The image's workerd is pinned with a checksum for each platform (`deploy/docker/workerd`). A weekly Dependabot PR moves it to the newest workerd. That PR merges only after these checks pass on the new binary (ADR-0047):

- the store conformance suite;
- the docker, Swarm and Helm smokes;
- the cluster failover test;
- the upgrade test, which starts the previous release on a bucket and then this image on the same bucket.

So a release carries a workerd that passed all of them.

### From 0.13 or older: a full stop and `migrate-bucket`

**Upgrade an installation of 0.13 or older with a full stop, never a rolling update.** The release after 0.13 moves to workerd 1.20261203.1. From 1.20261202.1 on, workerd keeps each Durable Object's cluster record in the store under a new name (`leader.json`, not `own.json`) and does not read the old one ([#414](https://github.com/cloudhal-dev/cloudhal/issues/414)). Started on a bucket that was not migrated, it would open the database as a new, empty one. An old and a new instance side by side would each run the same object.

At every start the image checks the bucket. It refuses to start while the bucket holds records of the older workerd, and it names the way out. The steps:

1. **Back up the store** ([backup and restore](#backup-and-restore)).
2. **Stop every instance.** With compose, `docker compose down` (volumes are kept). With Swarm, `docker service scale <stack>_cloudhal=0`. With Kubernetes, `kubectl scale statefulset <release>-cloudhal --replicas=0`. Wait until no instance runs. The migration refuses to run while any instance's lease in the store is live. A stopped instance clears its lease. A killed one's lease runs out about 20 s later.
3. **Run `migrate-bucket` with the new image.** It moves each `own.json` to `leader.json` and prints how many it moved. Add `--dry-run` to see the count first.

   ```bash
   docker compose pull && docker compose run --rm cloudhal migrate-bucket
   ```

   It needs only the store's settings, the same `.env`. With the CLI, `cloudhal selfhost migrate-bucket` does the same with those variables. Run it again and it finds nothing to move.
4. **Start the new image:** `docker compose up -d`.

On Swarm and Kubernetes the secrets live in the platform, so use `CLOUDHAL_MIGRATE_BUCKET=1` instead of step 3. Start one instance of the new image with that setting: it migrates before it starts. Then remove the setting and scale back.

- **Swarm:** `docker service update --image ghcr.io/cloudhal-dev/cloudhal:<new> --env-add CLOUDHAL_MIGRATE_BUCKET=1 --replicas 1 <stack>_cloudhal`. Once it is healthy, run `docker service update --env-rm CLOUDHAL_MIGRATE_BUCKET --replicas <n> <stack>_cloudhal`.
- **Helm:** after scaling to 0, run `helm upgrade <release> oci://ghcr.io/cloudhal-dev/charts/cloudhal --version <new> --reuse-values --set replicaCount=1 --set-json 'extraEnv=[{"name":"CLOUDHAL_MIGRATE_BUCKET","value":"1"}]'`. `--set-json` replaces the whole `extraEnv` list, so add any entries of your own to it. Once the pod is ready, run the same command with `--set replicaCount=<n>` and your own `extraEnv`. The chart has no pre-upgrade hook for this, because the migration must not run while the old pods do.

What the guard and the migration report:

- **`own.json` with no `leader.json`:** not migrated yet. Follow the steps above.
- **Both, with different contents:** a newer image already ran on the bucket before it was migrated. The objects may have started empty and gone their own way. `migrate-bucket` leaves them alone and exits with code 1. Stop every instance, restore the backup from step 1, and migrate.
- **Credentials without static keys** (a credentials file or an instance role): the guard cannot list the bucket and refuses to start. Run `migrate-bucket` once with static keys for the bucket. Then set `CLOUDHAL_BUCKET_GUARD=off`, which the log warns about at every start.

**Rollback** means restoring the store's backup from step 1. Never start an older image on a migrated bucket: it reads the stale records, and anything written since is lost.

**From the Node image (0.10.x and older).** That image ran `cloudhal studio` on Node and a static site. The workerd image cannot open its volume, and it refuses to start on one. It names the way out: export the site with the old image, start the new stack on new volumes, and import the archive.

```bash
docker run --rm -v cloudhal-data:/data ghcr.io/cloudhal-dev/cloudhal:0.10 cloudhal export --out /data/site.cloudhal
```

Then copy the archive out and import it into the new installation (`cloudhal import`, [site archives](site-archives.md)). Accounts are not part of an archive: create the Owner again with the setup link.

## Backup and restore

The store holds the whole installation: the database, media and the cluster's records. With the compose file that is the `cloudhal-store` volume. Stop the stack, archive that volume and start the stack again:

```bash
docker compose stop
```

```bash
docker run --rm -v cloudhal-store:/data -v "$PWD":/backup alpine tar czf /backup/cloudhal-store.tgz -C /data .
```

```bash
docker compose start
```

The `cloudhal-v2-data` volume holds each instance's working copy of its objects, which the store supersedes. Restore the store's archive into an empty `cloudhal-store` volume with `tar xzf`, and start on an empty `cloudhal-v2-data`. For an external store, use its own backups or versioning.

For one site rather than the installation, `cloudhal export` writes a portable `.cloudhal` archive ([site archives](site-archives.md)).

## Health

- `GET /api/health` on port 8787 answers `{ "ok": true }` without signing in, once the database is open and migrated. The image's `HEALTHCHECK` asks it every 30 s, and `docker compose ps` shows `healthy`.
- `GET /ready` on the cluster port answers 200 while the instance serves and holds its lease.
- The scheduler runs every minute on workerd's cron, once per installation however many instances there are.

## Limits

- **One site** per installation for now (RFC-0047 decision 2).
- **No edge cache.** Every page renders on request. Put a CDN in front if you need one. A shared cache with purge on publish is a later step.
- **Analytics** (Cloudflare Analytics Engine) is not available when self-hosting.
- **Deploying to Cloudflare** from the container is not set up; use the CLI on your machine for that.

## Building the image yourself

```bash
docker build --build-arg CLOUDHAL_VERSION=0.11.0 -t cloudhal:local deploy/docker
```

This builds a release: the CLI from npm and the release's signed bundle from GitHub, verified by `cloudhal selfhost fetch` (key and yank lists, signature, every file). From a checkout, the `edge` way packs this checkout's packages and builds its unsigned bundle:

```bash
node scripts/pack-packages.ts deploy/docker/tarballs && pnpm --filter @cloudhal/studio build && node scripts/selfhost-edge-bundle.ts deploy/docker/bundle --no-build && docker build -t cloudhal:local deploy/docker
```

`node scripts/docker-smoke.ts --image cloudhal:local` runs what CI runs after every build: SeaweedFS, the first site and owner, a publish, a restart, the Node-volume guard, and a second instance taking over while the first stops.
