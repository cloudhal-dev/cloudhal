# ADR-0051: Catalog contract: a versioned catalog with a compat gate, `ch-` names for new built-ins, a full-manifest catalog handshake, checks only on changed sections, visible drops, and read-time migrations

- Status: Accepted
- Date: 2026-12-04 (decided by Halil). RFC-0051 was accepted on 2026-12-04 with every recommended answer. Lands with rollout phase A.
- Related:
  - RFC-0051; #396 (Gap 2).
  - RFC-0049 / ADR-0049: the root `version-script`, `info --json` and `doctor`.
  - RFC-0050 / ADR-0050: the manifest is built from `virtual:cloudhal/theme-data`.
  - RFC-0020: amends §1 invariant 3. RFC-0015 / ADR-0030: amends §7 (D6) and narrows "Names are global".
  - RFC-0018: replaces §1's rename map. RFC-0042 §3.6, RFC-0045 §1: the feature handshake. RFC-0034; ADR-0012; ADR-0031.
- Sources:
  - The code at `origin/main` `069be632`. Key places:
    - `blocks.ts:106,773-776`;
    - `surfaces/tree.ts:170-208`;
    - `Surface.astro:21-36`, `Block.astro:25-37`;
    - `repair.ts:11-28,80-85`;
    - `admin-worker.ts:284-285,366`, `content-shared.ts:19-21`;
    - `pages.ts:54,101,205-230`, `sites.ts:94`;
    - `modes.ts:147-153`.
  - [UI SDK](https://ui-sdk.dev) (agent errors that name the valid options); [shadcn/ui](https://ui.shadcn.com/docs/changelog) registries (last-wins collisions).

## Context

The component and block catalog that agents build pages from has no version and no stability rules.
- A theme block can collide with a future built-in, and the registry then throws.
- The admin knows only its own bundled blocks, so attached sites' blocks go unchecked.
- A component whose stored data stops fitting vanishes from the live site without a placeholder, a log line or a tool that lists it.

## Decision

1. **Versions.**
   - `CATALOG_VERSION = "1.0"` lives in `core-ts/src/surfaces/catalog/version.ts`.
   - `since`, `stability` and `deprecated` are recorded on every primitive and built-in block.
   - Unstamped data counts as `1.0`.
   - A deprecated prop is marked `deprecated: true` plus `x-replacement`.
2. **The compat gate.**
   - `packages/core-ts/catalog-golden.json` is committed and refreshed by the `version-script`. It holds names, prop schemas without wording, limits, icons, actions, binding functions and rule hashes.
   - `scripts/catalog-compat.ts` runs in `pnpm check`. A breaking diff without a major bump fails.
   - Removals go through a one-major deprecation window into a `REMOVED` table.
3. **Names.**
   - `callout`, `button`, `embed` and `faq` are frozen.
   - New built-ins are primitives or `ch-*`.
   - A theme `ch-*` name fails deploy and dev.
   - A theme name equal to a lowercased primitive gets a `doctor` warning.
   - At runtime the built-in wins and the conflict is logged.
   - `cloudhal blocks rename` writes drafts and one snapshot; it replaces RFC-0018 §1's rename map.
4. **The handshake.**
   - `/__cloudhal/features` adds `catalog {version, hash}`.
   - `GET /__cloudhal/catalog` (same token, `no-store`) returns full `BlockType` data, checked with `checkBlockType` on arrival.
   - The admin builds one registry per site binding. Validation, the catalog tools, `/block-types` and Studio all use it.
   - Confirmations live in isolate memory. The admin asks again on an unknown name or a hash change.
   - Node and the playground pass `CATALOG_SUPPORTED`. Without a site binding the admin allows `1.0` only.
5. **Write rules.**
   - An async `checkCatalog` runs next to `checkGates`, after `migrateSurface`, on the sections a write adds or changes.
   - The results are 409 `catalog_unsupported`, or 422 `unknown_component` with alternatives as data. This applies to every authoring writer.
   - The carry-over writers keep and report unknown names: cross-site copies, translations, and a foreign `import_surface`.
   - Push, pull, import and restore go through `assertCatalog` and `assertSnapshotCatalog` in `sync-checks.ts`.
6. **Visible drops.**
   - `dropped[]` covers surfaces, component sections and directives, body fences, markdown field values and the footer region.
   - Previews draw a placeholder.
   - The live site keeps a reason-only `<template data-ch-dropped>` marker and logs a `cloudhal.block_drop` line, de-duplicated per isolate.
   - `list_broken_blocks` and `repair_blocks`, plus their REST routes, list and repair drops.
   - A deploy audit route runs as the operator.
   - Auto mode's `checkAutoPublish` takes `options.drops` for entries.
7. **Migrations and stamps.**
   - `migrateSurface` is pure and runs on every read path.
   - `catalogVersion` is stamped only on changed sections, after migration. Writers' values are ignored except in push and import.
   - Surface fences carry it in the info string.
8. **Theme stability tiers** are optional, default to `stable`, and are tagged in `catalogPrompt`.
9. **Contracts.**
   - `$defs.CatalogVersion` is added.
   - Surface and component sections get an optional `catalogVersion`.
   - A new root schema, `catalog-manifest.schema.json`, comes with valid and invalid fixtures.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| A manifest with names and hashes only | Small | Attached sites' blocks stay unchecked; Studio has no titles | Full `BlockType` data |
| Prefix theme names in stored content | No collisions | Breaks block portability; rewrites content | `ch-` for built-ins |
| Last-wins collisions | Simple overrides | The rendered block depends on load order | Built-in wins at runtime; deploy refuses |
| Re-check every stored section on each write | Strict | One stale component locks the page | Changed sections only |
| Apply a rename map on deploy | Converges the store | An implicit mass write | Read-time migrations plus explicit rename |
| Log only, no live marker | Cleaner HTML | Crawls and `render_page` can't find drops | Reason-only `<template>` marker |
| Derive the golden file from the last tag in CI | Nothing to commit | Hidden from review; needs the network | Committed file |

## Consequences

**Positive.**
- Catalog changes are reviewed against a contract.
- New built-ins can never break a theme.
- Attached sites get real validation, and Studio shows their blocks properly.
- Lost content becomes visible and repairable.

**Negative.**
- Agents now get a 422 for fresh unknown names where they used to get a silent keep.
- Each site binding costs one manifest fetch per isolate.
- The golden file must be kept current.

**Risks.**
- A stale admin isolate may hold an old manifest until a name is missing or the hash changes.
- A migration bug would show on every read.

Mitigations:
- the re-ask rules;
- pure, tested migrations;
- a one-release flag (`CLOUDHAL_CATALOG_UNKNOWN=keep`, the store option `unknownComponents`) that turns the 422 back into keep-and-report.
- an attached site whose Worker gives the admin no confirmed manifest (an old Worker, no answer, a manifest that fails its schema) keeps and reports fresh unknown theme block names instead of the 422; primitives stay strict, and Node and the playground still refuse (owner decision 2026-12-05).
