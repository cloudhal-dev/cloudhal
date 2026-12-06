# @cloudhal/storage

## 0.14.0

### Minor Changes

- 2fd11bf: Reader forms carry posts, they don't keep them: the contracts, the settings store and the delivery model (RFC-0053 stage B as amended by RFC-0057, P7a). Nothing reads or writes these tables yet, and forms stay off.
  - **Contracts.**
    - The new root `FormSubmission` is the document a form destination receives for one post. It is never stored. Its values are typed `text`, `personal` (email or tel), `number`, `date`, `choices` or `flag`. It carries the page the Form was on, and labels `links` and `no-script`. Its `id` is also the `Cloudhal-Delivery-Id` header.
    - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
  - **Storage.** Migration `0036_forms` adds `form_settings` (with the destinations and the per-minute rate) and `form_secrets`. No table holds a submitted value. Deleting a site deletes its form rows.
  - **`@cloudhal/forms`** (new, Worker-safe):
    - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1` for `pow`, `secrets`, `rl` and `webhook`), and `formKeyring` with an optional previous key for rotation.
    - Destinations: `FormDestination`, and `FORM_PROVIDERS`, the presets `mailbox`, `webhook`, `sheet-script`, `form-endpoint` and `worker` over three transports (`email`, `webhook`, `service`).
      - `checkDestination`/`checkDestinations` check them: https, a public DNS name, port 443, never the deployment's own hosts, reviewed hosts for the presets, at most five.
      - `destinationsFor` picks a Form's destinations; `isDelivered` judges an answer.
    - Delivery: `signDelivery` and `verifyDeliverySignature` (`Cloudhal-Signature: t=…,v1=…`, five-minute tolerance), and `DELIVERY_HEADERS`.
    - Settings: the settings model, off by default.
    - `@cloudhal/forms/sql`'s `SqlFormStore`: settings with CAS on `rev`, sealed secrets (opened with the previous key after a rotation), and `rotateWebhookSecret`, which shows a destination's signing secret once.
    - `@cloudhal/forms/testing` is its conformance suite.

### Patch Changes

- Updated dependencies [2fd11bf]
  - @cloudhal/core-contracts@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0

## 0.12.0

### Minor Changes

- c0e8651: RFC-0048 rollout step 2 adds the store side of agents' signed upload links. There are no agent tools or REST route yet; those come in steps 3 and 4.
  
  - **Migration `0035_agent_uploads`.** This additive migration adds `purpose`, `attempts`, `complete_by`, `received` and `asset_id` to `media_uploads`, plus an index on `(site_id, state)`. Studio's tickets become `purpose = 'studio'` rows and behave as before. Studio's ticket queries now read only those rows.
  - **`store.uploads` (`AgentUploads`).**
    - `open` creates a row bound to one file: size, type and a required SHA-256. It is created only while the key (10) and the site (50) are under their open limits and the site quota can hold the declared bytes beside the uploads in progress.
    - `receive` is the link's PUT. It claims the row with a CAS before reading any byte and stages exactly the declared bytes. Images are buffered and stripped; other files are streamed. A refused PUT reopens the row, up to three attempts.
    - `complete` inserts the asset node in one guarded `batch()`. The batch requires the row to be `received` before `completeBy` and the blob to be stored, and anchors the row's `completed` state and the lease release on the new node's hash. Repeating the call returns the same asset.
    - `stats` returns the pending uploads, for the daily limit.
  - **Staging is split out.** `ingestAsset` and `ingestAssetStream` now run staging (`media/stage.ts`: lease, put, verify, `stored`) and then completion (node and lease release). The agent link runs the two steps separately and holds the lease until `completeBy`. Unfinished uploads are then collected by the existing media garbage collection.
  - **Blob leases are never shortened.** `leaseBlob` keeps the longer of the old and new lease.
  - **New invariant codes**, with their HTTP statuses: `checksum_mismatch` and `size_mismatch` (400); `upload_used`, `upload_expired` and `too_many_attempts` (410); `too_many_uploads` and `upload_pending` (409).
- 42ee52a: Observability for self-host (#293; RFC-0047 §7a).
  - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` takes `https://` too, and `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's headers. Every export carries `x-cloudhal-instance` and `x-cloudhal-version` headers for the collector to turn into resource attributes.
  - **Metrics.** The admin Worker gains `GET /api/metrics` (Prometheus text). It is off unless `CLOUDHAL_METRICS_TOKEN` is set, and then answers only that bearer token. It covers requests of the admin and site Workers (the site's through `/__cloudhal/metrics`), publish durations, scheduler lag and health, and store errors.
  - **Supporting changes.** `D1Driver` takes an `onError` hook, and `@cloudhal/core-ts` exports the per-isolate counters (`RequestMetrics`, `Histogram`).
  - **Recipes.** The compose file gains an `otel` profile (an OpenTelemetry Collector with `otel-collector.yaml`), Caddy no longer serves `/api/metrics` publicly, and the Helm chart gains `otel.headersSecret` and `metrics.enabled`.

### Patch Changes

- 71e377e: Graph writes caught while D1 moves (#324) are no longer lost or applied twice. When a write gets D1's transient error (a graceful handoff in a self-host cluster, a deploy or an eviction on Cloudflare), the store reads its aim back:
  - the new content hash, or the operation's `op_guards` row, means it applied and is reported as a success;
  - the node still at the revision it read means the write was lost, and it runs once more;
  - anything else is a `ConflictError`, as for any concurrent change.
  
  This covers single-node CAS writes, every `OpBatch` operation, site updates and publishes, entry and page deletes, snapshots and scheduled release publishes. `@cloudhal/storage` exports `isTransientD1Error`.
- 4360189: `D1Driver` retries a read-only `get` or `all`, about 2 s in all, when D1 lost the request in transit ("Network connection lost", a Durable Object reset). This happens when D1's object moves: on Cloudflare after a deploy or an eviction, and in a self-host cluster on every graceful handoff (RFC-0047 §7). The cluster failover test (#290) found it as one 503 page during a SIGTERM. Writes and batches are never retried, because a lost write may still have been applied. `readRetryDelaysMs: []` turns the retries off.
- b16a16e: `cloudhal studio` on Node no longer fails a sign-up (422 "Failed to create user: database is locked") when the store writes during it (#342). Better Auth and the store hold two connections to the project's `data.db`. A Better Auth transaction spans awaits (a sign-up reads, hashes the password, then writes), and a store write in between made its snapshot stale, or, once it had written, had to wait for SQLite's lock with the event loop blocked. Each SQLite file now has one in-process lock (`sqliteFileLock`, `@cloudhal/storage/sqlite`): Better Auth's transactions hold it from `BEGIN IMMEDIATE` to `COMMIT`, the store's driver takes it for each statement, and it is re-entrant inside a transaction. Both connections set a 5 s busy timeout for writers in other processes. Cloudflare and the workerd self-host image (D1) are not affected.
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [fd496b4]
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- 5f4ce1b: `migrate()` is safe when several instances start together on one store (#309). A run that loses the race for a migration now sees the peer's `_migrations` row and moves on, instead of throwing `StorageError: migration "…" failed` from the losing instance's first request. Each migration still applies at most once: its statements and its primary-key row stay in one atomic `batch()`. A migration that is still not applied after its batch fails throws as before. The admin Worker's retry-once wrappers around `migrate()` are gone.
- @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [61825b8]
  - @cloudhal/core-contracts@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0

## 0.8.0

### Minor Changes

- d107895: Reference fields get their index and integrity rules (RFC-0045 §2, rollout step 2a, #114). Both new field types stay refused on every write path in production, so no reference value can exist yet; the store and the shared suites run them through `SiteGraphStoreOptions.fieldTypes` and `CopySiteOptions.fieldTypes`.
  
  - **Storage.** Migration `0033_entry_refs` adds `entry_refs`, one row per stored reference value, removed with its site.
  - **Store.** Entry writes keep the rows in their own batch and check their targets at batch time (`unknown_entry`, `reference_target_moved`). Deletes, moves and group changes are refused while a published entry shows a reference to the group's last usable member (`entry_referenced`, `reference_target_moved`, `field_operation_running`). Imports rebuild the rows beside a written node set. Field operations naming a reference or repeater field answer `field_operation_unsupported`. Definition changes that would strand values are refused (`field_key_in_use`, removed target collections or sub-fields, `multiple`).
  - **API and MCP.** The new refusals answer 409 or 422, with MCP hints.
  
  **Behaviour changes on existing sites** (RFC-0045 decision 3):
  
  - relinking a node that other nodes use as their translation group is refused (`translation_group_in_use`, 409);
  - `resolveFields` and the store read an original's non-localized values only when the original's own group is its id: a node relinked into another group lends them to nobody (OQ 14). The list-values fingerprint format moves to 2, so every listed collection's `entry_list_values` rebuild once (`lists.backfill`); listings scan until they are ready;
  - a change of `translation.group` alone gets the same source-group check as a source change, and a write joining a group checks that its node is still that group's original;
  - imports store node bodies in canonical form (the hash is unchanged);
  - deletes, moves and group changes of entries carry the collections anchor, and entry writes that change `fields` or `collection` carry the definitions anchor: a concurrent change of the collections' settings makes them answer 409, and a retry succeeds. The anchors compare the stored text read when the write is planned, so site rows stored with any key order work;
  - field operations that would turn a field into a reference or repeater answer `field_operation_unsupported` (409) instead of `fields_unsupported`.

### Patch Changes

- Updated dependencies [b6cf70f]
  - @cloudhal/core-contracts@0.8.0

## 0.7.3

### Patch Changes

- @cloudhal/core-contracts@0.7.3

## 0.7.2

### Patch Changes

- @cloudhal/core-contracts@0.7.2

## 0.7.1

### Patch Changes

- @cloudhal/core-contracts@0.7.1

## 0.7.0

### Minor Changes

- 6057871: Remote MCP clients can now authorize with OAuth 2.1 against the deployment itself (RFC-0044 Phase 2, ADR-0045). Better Auth's `mcp()` and `jwt()` plugins run in the Studio's auth instance when the runtime has a stable public origin: the admin Worker uses its origin, `cloudhal studio` needs `--base-url` / `CLOUDHAL_BASE_URL` (it logs why OAuth is off otherwise), and `CLOUDHAL_MCP_OAUTH=off` turns it off. Access tokens are Ed25519 JWTs bound to `/mcp` for one hour, refresh tokens rotate with a 30-second reuse window, and each connection is approved on Studio's new consent screen (`/oauth/consent`), which narrows the requested scopes by the member's role and records an `agent_grants` row (migration `0031_oauth`). A token resolves to the same principal an agent key does; revoking a connection (`DELETE /api/agent-grants/:id`) or removing the member refuses it on its next call. The Better Auth family moves to 1.7.18. Client registration (CIMD, DCR) and the "Connected agents" screen follow in Phase 3.

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Cloudhal's own rate-limit counters move out of Better Auth's `rateLimit` table into `rate_limits` (migration `0030_rate_limits`, #168). This covers the hourly cap of 3 reset mails per address, the per-minute buckets of the public token endpoints and each agent key's window. Better Auth prunes `rateLimit` by its own 60 s window, so the hourly reset-mail cap used to restart about a minute after any sign-in from the same address. Each hit counts in one statement (an upsert with `RETURNING`). Because the keys come from client addresses and submitted email addresses, about one hit in 32 also deletes up to 500 expired counters through an `expires_at` index. The migration deletes the old `cloudhal:` rows from `rateLimit`, so each counter starts over once at upgrade.
- @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3

## 0.6.2

### Patch Changes

- 970c8a1: createMiniflareDoSqlite() sends its Durable Object calls over kept-alive connections instead of opening a new TCP connection per call through Miniflare 4's dispatchFetch, so long suites no longer exhaust local ports on macOS (#116).
- 6cb7945: Migration `0029_entry_list_values` (RFC-0042 §4, #110): `entry_list_values`, the indexed list-field values of entries (field, presence, number, text, collection-sort key, creation time, node, locale and status) with a query index and a per-node index, and `entry_list_state`, each listed collection's readiness (definition fingerprint, ready flag, backfill epoch and cursor). DDL only; existing data is untouched.
- 8a30e30: The `./testing` subpath now ships. The published packages pointed `./testing` at `dist/src/testing.js` and `.d.ts`, but the build left those files out, so importing `@cloudhal/{storage,analytics,comments,schedules}/testing` failed with ERR_MODULE_NOT_FOUND. The suites run on your own vitest, 3 or later, which is an optional peer dependency. `@cloudhal/storage`'s Miniflare helpers also load your own `miniflare`, an optional peer of any version. The ranges are wide on purpose. When a direct dependency's optional peer does not match the copy in your project, npm stops with ERESOLVE, even if nothing imports `./testing`. No semver range matches the prerelease miniflare that wrangler currently brings in, so with a narrower range npm would install a second miniflare beside it.
- @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- @cloudhal/core-contracts@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [c287a09]
  - @cloudhal/core-contracts@0.4.0

## 0.3.13

### Patch Changes

- @cloudhal/core-contracts@0.3.13

## 0.3.12

### Patch Changes

- @cloudhal/core-contracts@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2

## 0.3.1

### Patch Changes

- 4a46df0: The CLI ships a freshly built Studio: 0.3.0 shipped one built before Studio's playground mode, so a playground opened at the sign-in page. On a playground, Studio's site sidebar also leaves out Analytics, Activity, Approvals, Agents and Schedules, and a `403 playground` answer reads as a feature that is off (no retries, no error states). `FetcherBlobStore` with `keys` never fetches another key: a static-assets binding with SPA fallback answers 200 for missing files.
- @cloudhal/core-contracts@0.3.1

## 0.3.0

### Minor Changes

- c70d3fa: New `@cloudhal/storage/do-sqlite`: `DoSqliteDriver`, a `SqlDriver` over a SQLite-backed Durable Object's storage, with an atomic `batch` (`transactionSync`) and D1's limits (RFC-0036). New blob stores at the root: `SqlBlobStore` keeps blobs in a table of the same database with per-object and total caps, `LayeredBlobStore` reads a writable store over a read-only one, and `FetcherBlobStore` reads static files through a Worker `ASSETS` binding. `@cloudhal/storage/testing` gains `createMiniflareDoSqlite()`, which runs any `SqlDriver` suite on Durable Object SQLite.

### Patch Changes

- @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- @cloudhal/core-contracts@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
