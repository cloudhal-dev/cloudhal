# Architecture Decision Records

One file per decision, numbered, immutable once accepted (write a new ADR to supersede). Template:

```markdown
# ADR-NNNN: Title
- Status: Proposed | Accepted | Superseded by ADR-NNNN
- Date: YYYY-MM-DD
- Related: RFC-…, ADR-…
- Sources: primary links the decision was verified against
## Context
## Decision
## Alternatives considered
| Alternative | Pros | Cons | Why not |
## Consequences (positive / negative / risks)
```

| # | Title |
|---|---|
| [0001](0001-contract-pipeline.md) | JSON Schema is the contract source; TS and Rust are generated |
| [0002](0002-storage-interface.md) | Thin SQL/blob driver interface, batch-only, two backends |
| [0003](0003-studio-architecture.md) | Studio is a Vite React SPA on Kumo; Astro only renders sites |
| [0004](0004-mcp-server.md) | Stateless MCP server (spec 2026-07-28), layered approval |
| [0005](0005-skills-format.md) | Skills follow the Agent Skills spec; Cloudhal data in metadata |
| [0006](0006-toolchain-and-runtime.md) | Node-first toolchain and runtime (the planned Bun support was not built; addendum) |
| [0007](0007-license-and-community.md) | Apache-2.0 open core, DCO, Contributor Covenant 3.0 |
| [0008](0008-runtime-validation-and-d1-testing.md) | Precompiled schema validators; D1 tested through Miniflare |
| [0009](0009-renderer-sources-and-local-dev.md) | Renderer: live in dev, snapshot in builds; starters own routes |
| [0010](0010-auth-better-auth.md) | Better Auth for identity, tenants and MCP authorization |
| [0011](0011-agent-layer.md) | Agent layer: SDK-free policy/audit/skills, MCP wrapper, MRTR approval + token fallback, API keys |
| [0012](0012-cloudflare-deployment.md) | Cloudflare: site + admin Workers, pointer-flip publishing, Workers Cache, signed previews |
| [0013](0013-npm-packaging.md) | npm packaging: sources in the repo, dist in tarballs; CLI ships Studio/starters/skills; create-cloudhal |
| [0014](0014-out-of-band-approvals.md) | Approvals in Studio: single use, bound to the call and the content state; no agent self-approval |
| [0015](0015-agent-modes.md) | Agent modes: plan, manual, edits, auto (low-risk publishes), bypass (local only) |
| [0016](0016-time-boxed-elevation.md) | Time-boxed elevation: a more autonomous mode until a set time, computed per call, audited |
| [0017](0017-taxonomy-and-redirects.md) | Taxonomy and redirects are graph nodes; terms referenced by id; governed rename/merge with automatic 301s (RFC-0002) |
| [0018](0018-roles-and-invites.md) | Staff roles are scope sets; agent keys never exceed their creator; approvals follow roles; invites are one-time links (RFC-0005) |
| [0019](0019-navigation-menus.md) | Menus are Menu nodes with a tree of id-referenced items; agent edits always approved (RFC-0003) |
| [0020](0020-assets-and-media.md) | Assets are content-addressed nodes with SHA-256; SSRF-safe agent fetch; asset:upload / asset:manage (RFC-0004) |
| [0021](0021-site-analytics.md) | Site analytics: first-party cookie-less script, Workers Analytics Engine via bindings (no token), D1 rollups, `analytics:read` (RFC-0006) |
| [0022](0022-reader-comments.md) | Reader comments: guest comments held for moderation, D1 outside the graph, first-party proof of work, agents label and hide while people approve (RFC-0007) |
| [0023](0023-schedules.md) | Schedules: content releases pinned to exact versions, render-time time gates, one every-minute tick (cron or DO alarm), deterministic jobs plus MCP agent tasks (RFC-0008) |
| [0024](0024-snapshot-bundles.md) | Snapshot bundles: the site Worker loads a published snapshot from 256-node shard objects, written at publish and read-through; per-node blobs stay the source of truth (RFC-0010) |
| [0025](0025-email-delivery.md) | Email delivery: one `MailSender` on the Cloudflare Email Service binding, locked to one sender; emailed invites and self-service password reset (RFC-0011) |
| [0026](0026-html-body-sanitizer.md) | HTML bodies are sanitized at render time: parse5 (spec-compliant, Worker-safe), a fixed allowlist, our own serializer; stored content unchanged (RFC-0012) |
| [0027](0027-observability-and-placement.md) | `cloudhal.json` `observability` (log sampling, opt-in traces) and `placement: "smart"` for the admin Worker; query strings always redacted from logs and traces (RFC-0013) |
| [0028](0028-body-blocks-and-operations.md) | Bodies stay markdown under profile v1 with a store-maintained block index (`profile`, `blocks`); agents edit by block with `get_body`/`edit_body` (apply, rebase, propose); diffs and proposals by block (RFC-0014) |
| [0029](0029-ai-commands-and-model-choice.md) | In-editor AI on Cloudflare Workers AI (binding on Workers, REST from Node, optional AI Gateway); the model is chosen per site; `ai:invoke` person-only, daily cap, audited without text (RFC-0016) |
| [0030](0030-block-registry.md) | One block registry for page sections (`component` kind) and bodies (markdown directives); props in a JSON Schema subset checked by an `eval`-free interpreter that also drives Studio forms; global English type names (RFC-0015) |
| [0031](0031-theme-and-ui-generator.md) | A generator that writes data only: theme settings in `Site.theme.config` (declared by the theme, props subset, contrast rules), plans applied as drafts or proposed, Studio panels as validated Kumo catalog trees with allowlisted components, scoped read-only data and actions through the policy engine (RFC-0017) |
| [0032](0032-icu-messages.md) | Studio messages are an ICU MessageFormat 1 subset (plural, select, selectordinal, number), compiled to data at build time by `@cloudhal/messages` (no parser shipped, no `eval`); parameter types generated from English (RFC-0032) |
| [0033](0033-rtl-layout.md) | Right-to-left Studio — logical properties (codemod + design-lint rule), `DirectionProvider` and `<html dir>` from the locale registry, a `DirectionalIcon` block, a generated Kumo patch until upstream ships logical properties |
| [0034](0034-translation-platform.md) | Translation workflow — the repo stays the source of truth, nested ICU JSON export/import with the checks on every import, Weblate self-hosted (Tolgee as the alternative), AI drafts by an agent skill uploaded as needing review |
| [0035](0035-multilingual-publishing.md) | Published content in several languages: one node per locale in translation groups (source rev/hash, method, provenance, review), structure keeps per-locale maps, locale in the URL with generated `hreflang`, linked landing-page layouts, agents draft behind glossary/checks/score while people review and unreviewed machine text is labelled, Site = publication (RFC-0033) |
| [0036](0036-multi-site-installations.md) | Multi-site installations: one Studio, D1 and R2 manage many isolated sites (per-site roles, export and delete), created empty or as editions, served by hostname through `site_hosts` with per-Worker allow-lists, one theme per site Worker and several site Workers per installation (RFC-0034) |
| [0037](0037-domain-strategy.md) | Domain strategy: `cloudhal.com` is marketing, a future hosted control plane and the playground; `cloudhal.dev` is docs, schemas, registry and the open-source home; customer sites never run on either (they deploy into the customer's own Cloudflare account), so no third domain or PSL entry |
| [0038](0038-public-playground.md) | Public playground: one SQLite Durable Object per visitor holding store, API and renderer; `@cloudhal/storage/do-sqlite` and SQL/layered/fetcher blob stores; a deny-list guard in the Worker and the API with a route-walk test and a fixed Editor principal; 60-minute TTL with a 2-hour cap; private, uncached session pages (RFC-0036) |
| [0039](0039-cloudhal-dev-docs-site.md) | cloudhal.dev: Starlight in `apps/docs` over the repo's `docs/`, generated reference, a link contract checked in CI (301s, permanent `/schemas/v1`, `/e/<code>` pages from one error-code registry), docs for agents (`.md` per page, `Accept: text/markdown`, `llms.txt`, a standalone read-only docs MCP at `cloudhal.dev/mcp`, none in `cloudhal mcp` (amended)); all ADRs and RFCs published (RFC-0037) |
| [0040](0040-collection-permalinks.md) | Collection permalinks: `Site.collections.<key>.permalink` (default `/<collection>/{slug}`, v1 a fixed prefix plus `{slug}`), a closed token set, `entryPath`/`entryAt` in core-ts, redirects derived from the change, collisions refused at write (RFC-0038) |
| [0041](0041-site-archives.md) | Site archives: `cloudhal export`/`import`, a deterministic `.cloudhal` tar of NDJSON parts and media with per-file SHA-256, ids kept, bootstrap/`--replace` (snapshot first)/`--dry-run`, graph only and no built-in encryption (RFC-0039) |
| [0042](0042-first-class-collections.md) | First-class collections: `Site.collections` is a registry (declared keys, collections with entries, `posts`) with no data migration; per-locale labels, icon, feed, sitemap and sort; immutable keys; a new collection's prefix checked for overlaps; agents create collections only through approved `create_collection` (RFC-0040) |
| [0043](0043-typed-custom-fields.md) | Typed custom fields: nine closed types on `Site.collections.<key>.fields` (discriminator `type`), values in `ContentEntry.fields`, one eval-free checker (`@cloudhal/core-ts/fields`) for store, API and MCP that also emits the agents' JSON Schema, `requiredToPublish` at review and publish, per-field localization, definitions on the site node with caps, renames/type changes/removals only as snapshotted, approved operations (RFC-0041) |
| [0044](0044-collections-stage-3.md) | Collections stage 3: JSON-LD presets (Event, JobPosting, Product, Recipe) mapped from fields through a closed table, expiry as a render-time gate (`unlist`/`hide`, no automation), listings filtered and sorted by field with one shared evaluator and no indexes yet, listing pages as ordinary pages and per-collection feeds through a middleware (RFC-0042) |
| [0045](0045-mcp-authorization-server.md) | MCP authorization server: Better Auth `mcp()` + `jwt()` on the Studio database, issuer `<public origin>/api/auth`, Ed25519 JWT access tokens (1 h, `aud` = `/mcp`) verified locally plus one `agent_grants` read per call, refresh rotation with a 30 s reuse window, consent on Studio's screen narrowed by the installation role, a token resolves to the same `Principal` as a key; no AS without a stable public origin (RFC-0044 Phase 2) |
| [0046](0046-references-and-repeaters.md) | Collections stage 4: `reference` fields store a translation group id resolved per site and locale, `repeater` fields hold up to 50 flat items; an `entry_refs` index written in each entry's batch guards deletes, moves and group changes only while a published entry shows the reference, with every race closed by batch-time anchors and guards (RFC-0045) |
| [0047](0047-image-workerd-pin.md) | The self-host image's workerd: an npm package of its own in `deploy/docker/workerd` whose lockfile pins every platform's SHA-512, installed with `npm ci`; Dependabot bumps version and checksums weekly, gated by `docker.yml` (conformance, the docker, Swarm and Helm smokes, the failover test); never the Miniflare pin (RFC-0047 §1, §11) |
| [0048](0048-signed-agent-uploads.md) | Signed upload links for agents: `create_upload` mints one single-use PUT bound to the exact size, type and SHA-256, proxied through the API on every host; `complete_upload` creates the asset; the one `upload-link` route requirement amends RFC-0005 I15 (RFC-0048) |
| [0049](0049-project-file-ownership.md) | Project file ownership: five zones decided by the CLI from a starter index keyed by release, a manifest that records only the release, a managed AGENTS.md block and two coding-agent skills, `cloudhal info`/`doctor` and a dependency-only `upgrade`, one stability promise (RFC-0049) |
| [0050](0050-platform-kit.md) | Platform kit: `./view` (`loadView`) and `KitLayout` in the renderer, a generated `platform.css` in a nested `cloudhal` layer injected into every project, opt-in kit mode with injected routes, template hooks with today's props, `overlaysHeader`, `upgrade --files` with the route unit (RFC-0050) |
| [0051](0051-catalog-contract.md) | Catalog contract: a versioned catalog with a committed golden file and compat gate, `ch-` names for new built-ins, a full-manifest catalog handshake and per-binding registries, checks only on changed sections, visible drops with repair tools, read-time migrations (RFC-0051) |
| [0052](0052-block-names.md) | Block names: `ch-` reserved for built-ins and refused in themes at deploy and in dev, a `doctor` warning for names that shadow a primitive, the built-in wins at runtime with one log line, explicit `cloudhal blocks rename` (drafts, one snapshot) in place of RFC-0018 §1's rename map for block types (RFC-0051 §2) |
| [0053](0053-ui-sdk-reference-not-dependency.md) | UI SDK is a structural reference, not a dependency: no `@ui-sdk/*` imports or interop adapter; its method (one spec per primitive, server ARIA, `data-slot` and presence state, intent docs, errors that name options, per-component quality checks) is built in our own code; small pure algorithms ported under Apache-2.0 with `THIRD_PARTY_NOTICES.md` (#413) |
| [0054](0054-primitive-specs.md) | One spec per primitive (`PrimitiveSpec`, derived catalog, meta and traits), `defineRenderer` with `data-slot` and presence state, `ch-` classes frozen for major 1, opt-in markup versions reported in the features object, typed runtime-module sources, a per-primitive quality matrix (RFC-0052) |
| [0055](0055-catalog-docs-and-intents.md) | Intents and docs on every primitive spec, generated catalog docs committed and shipped in `@cloudhal/core-ts` (`./docs/catalog/*`) and rendered on cloudhal.dev, the skill's `components.md` by intent, tiered prompts with token budgets, intent-ranked errors, write-time aliases (RFC-0054) |
| [0056](0056-display-and-navigation-primitives.md) | Display and navigation primitives as catalog 1.2 (experimental first), one pagination renderer for the kit and the primitive with UI SDK's range ported under Apache-2.0, surface paging by path with a cap, every added word a kit string with `kitPlural` (RFC-0055) |
| [0057](0057-reader-forms.md) | Reader forms: closed catalog fields with no regex or action props, a linear multilingual deny-list, the published page as the schema, a person at publish in every mode (RFC-0053); addendum: submissions are delivered to the owner's destinations and never stored (RFC-0057) |
| [0058](0058-browser-agents-on-sites.md) | Browser agents on sites: visitor sites only, plain HTML first, consent never a tool parameter, `toolautosubmit` platform-decided, same-origin read-only tools, `Permissions-Policy: tools=()` where no tools, honeypots out of agents' reach, bot identity never grants access, Studio deferred (RFC-0056) |
| [0059](0059-live-workspace.md) | Live workspace: one server-authoritative room per document and a lobby per site on Durable Objects (Cloudflare, workerd cluster, in process on Node); the store stays the truth; agents only through MCP (tool calls, `subscriptions/listen`), with session runs nested by `parentRunId`; claims as fenced leases, work items and FIFO queues; people win, agents scale by scope with group commit and backpressure; a commit-based collab authority with server-side rebase for bodies; no CRDT as the source of truth; EmDash a reference only (RFC-0058) |
| [0060](0060-snapshot-trees.md) | Snapshot trees: 256 content-addressed buckets by `sha256(nodeId)` with the manifest inline, Snapshot `schemaVersion` 2, render packs per bucket and lazy entry bodies above 8 MB, mark-and-sweep retention with opt-in squash, then a history Durable Object per site (`SiteHistory`; no facets) (RFC-0059) |
