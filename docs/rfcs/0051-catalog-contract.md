# RFC-0051: Catalog contract: versions, block names, a catalog handshake and visible drops

- Status: Accepted (2026-12-04, by Halil), with every open question's recommended answer; see "Decisions (2026-12-04)". ADR-0051 records the decision.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-04
- Related:
  - #396 lists three gaps; this RFC covers Gap 2.
  - RFC-0049: this RFC adds `catalogVersion` to `info --json` and a `doctor` code. Its phases A and B depend on RFC-0049 phase A and its root `version-script`.
  - RFC-0050: phase D here depends on its `virtual:cloudhal/theme-data`, at RFC-0050 phase D.
  - RFC-0020: §1 invariant 3, §2, §5, and the Status note "recorded, not enforced".
  - RFC-0015: §6, and §7 (D6, D7). ADR-0030: "Names are global".
  - RFC-0018: §1, the theme rename map, and §3, line 124.
  - RFC-0042 §3.6 and RFC-0045 §1: the feature handshake for gates and fields.
  - RFC-0034: cross-site copies. ADR-0012: isolate memory. ADR-0031: agents write data.
- Code read (`origin/main` at `069be632`):
  - `packages/core-ts/src/`:
    - `blocks.ts`;
    - `surfaces/{catalog,checks,repair.ts,prompt.ts,body.ts}`;
    - `store/{validation,pages,sites}.ts`;
    - `fields/value-checks.ts`;
    - `surface-interop.ts`.
  - `packages/astro-renderer/src/`:
    - `surfaces/{tree,html}.ts`;
    - `components/{Surface,Block}.astro`;
    - `cloudflare-entry.ts`.
  - `packages/cloudflare/src/`: `features.ts`, `admin-worker.ts`, `sync-checks.ts`.
  - `packages/cli/src/`: `deploy/attach.ts`, `blocks.ts`.
  - `packages/mcp-server/src/`: `surface-tools.ts`, `body-tools.ts`, `content-shared.ts`, `publish-gate.ts`.
  - `packages/agent-runtime/src/modes.ts`.
  - `apps/studio/src/components/SurfaceSectionEditor.tsx`.
  - `packages/core-contracts/schemas/{common,section}.schema.json`.
- Prior art (checked 2026-12-04):
  - [UI SDK](https://ui-sdk.dev) ([vercel-labs/ui](https://github.com/vercel-labs/ui)): agent errors that name the valid options, and docs that ship with each installed version.
  - [shadcn/ui](https://ui.shadcn.com/docs/changelog) registries: namespaced sources, last-wins collisions.

## Summary

Agents build pages from a catalog of components and block types. The catalog has no version and no stability rules, and a component whose stored data stops fitting vanishes from the live site without a signal. This RFC:
- versions the catalog;
- reserves names so built-ins and theme blocks never collide;
- lets the admin learn the deployed site Worker's full catalog, as it already does for gates and fields;
- makes every drop visible and repairable.

## Motivation

- **Nothing versions or checks the catalog.** A catalog's only identity is `<theme>@<major>` (`surfaces/catalog/index.ts:58,95`; `section.schema.json:101-105`), and RFC-0020's Status calls it "recorded, not enforced". `PrimitiveType` has no version or stability tier (`catalog/props.ts:7-16`). Nothing stops a release from removing or narrowing a prop that stored pages use.
- **Drops are silent.**
  - Invalid props drop a component and its children (`tree.ts:208`).
  - A structural issue drops the whole surface (`tree.ts:180-181`).
  - `Surface.astro:21-36` never draws `tree.unknown`. RFC-0020 §1 invariant 3 promised a labelled placeholder in previews.
  - `Block.astro:25-37` draws nothing for an unknown or misfitting block.
  - The live site shows nothing, logs nothing, and no tool lists drops.
- **Repairs can lose data or guess.** Unknown props are deleted (`repair.ts:80-85`), so a renamed prop loses its value. Nearest-name snapping (`repair.ts:11-28`) can turn a removed component into a different one.
- **Names collide.** Built-in and theme block names share one namespace (RFC-0015 D7). A collision throws in `createBlockRegistry` (`blocks.ts:773-776`). If we shipped a built-in named like an existing theme block, that project's next deploy and `cloudhal dev` would fail until the theme renamed its block.
- **The admin does not know the site's blocks.**
  - The admin Worker builds its registry from the blocks bundled into it (`admin-worker.ts:284-285,366`).
  - A Worker attached for another theme (`deploy/attach.ts:1-12`) has blocks the admin never sees. Writes of those blocks are kept unchecked and reported in `unknownBlocks`.
  - Studio reads component titles and editable text from the built-in catalog only (`SurfaceSectionEditor.tsx:22`), so theme blocks show raw names and their text can't be edited in place.
  - The handshake that guards gates and fields (`features.ts`) says nothing about blocks.

RFC-0049 promises that owners' files keep working. This RFC makes the same promise for the data agents write.

## Proposal

### 1. Versions and stability

```ts
// core-ts/src/surfaces/catalog/version.ts (a new module; blocks.ts is at 798 of 800 lines)
export const CATALOG_VERSION = "1.0";      // "<major>.<minor>", compared numerically: 1.10 > 1.7
export const UNSTAMPED_VERSION = "1.0";    // what a section without catalogVersion counts as

interface CatalogEntryMeta {               // on PrimitiveType and built-in BlockType
  since: string;                           // every existing entry: "1.0"
  stability: "stable" | "experimental" | "deprecated";
  deprecated?: { since: string; removeAfterMajor: number; replacement?: string };
}
```

- **Version.** Primitives and built-in blocks share `CATALOG_VERSION`. It starts at `1.0` for today's catalog, so unstamped data and old site Workers mean the same thing.
- **Theme blocks** may declare `stability`, which defaults to `stable`. Their compatibility is the theme author's concern. Drops make breakage visible (§4).
- **A deprecated prop** is marked `deprecated: true` plus `x-replacement: "<prop>"` in its props schema. This follows the subset's `x-*` keys (`blocks.ts:124-141`). Agents read these schemas as JSON Schema, where `deprecated` is a boolean. A CLI older than the release with phase A refuses themes that use the new keys; the release notes say so.
- **What counts as breaking** (needs a major):
  - removing or renaming a component or a prop;
  - narrowing a type, an enum, a range or a children rule;
  - making a prop required;
  - changing `where`;
  - changing a stored value's meaning;
  - lowering `SURFACE_LIMITS` or `BLOCK_LIMITS`;
  - removing an icon, a `SURFACE_ACTIONS` action or a binding function.

  `experimental` items may change in a minor.
- **The compat gate.** `packages/core-ts/catalog-golden.json` holds the last release's names and prop schemas, without `title`, `description` or `x-labels`, so that wording and translation edits pass. It also holds the limits, the icon set, the actions and the binding functions, plus hashes of `checks/rules.ts` and `carousel.ts`.
  - RFC-0049's root `version-script` refreshes the file.
  - `scripts/catalog-compat.ts` runs in `pnpm check`. It fails on a breaking diff that comes without a major bump. A changed rule hash fails until the PR updates the golden file, which puts the change in front of a reviewer.
- **Deprecation window.**
  - A deprecated item stays valid and rendered for the rest of its major and through the next one.
  - It then moves to a `REMOVED` table: `{ name, removedIn, replacement?, migrate? }`.
- **What agents see.**
  - `catalogPrompt` opens with `catalog blog · core 1.0`.
  - It tags experimental entries, with one rule line: prefer stable entries.
  - Deprecated entries collapse into one line: "Do not use: X → Y".
  - `get_catalog` adds `catalogVersion` and `tiers`.
  - `cloudhal info --json` adds `catalogVersion`.

### 2. Block names

- **Primitives never collide with theme blocks.** Theme block names are lowercase (`BLOCK_NAME`, `blocks.ts:106`), and primitives are PascalCase.
- **New built-ins.** The four lowercase built-ins, `callout`, `button`, `embed` and `faq`, are frozen. Every new built-in is either a primitive or a block named `ch-<name>`, so we never take a name a theme may use.
- **Checks at deploy and in dev.** These run in the CLI's checks, not in `checkBlockType`, which runs when a theme loads at runtime:
  - A theme block named `ch-*` is an error.
  - A theme name equal to a lowercased primitive (`card` vs `Card`) is the `doctor` warning `block_name_shadows_primitive`, never a deploy error. The four frozen built-ins are exempt.
  - Before a new primitive ships, a test checks its name against the starter's and every fixture's block names.
- **Stored names stay plain.** This keeps D7's goal: blocks stay portable across themes. A source address like `@theme/testimonial` may appear in CLI output only.
- **Runtime collisions.** At runtime the built-in wins and `cloudhal.block_name_conflict` is logged; rendering and the admin no longer throw. Deploy and dev stay hard errors.
- **Renaming.** `cloudhal blocks rename <from> <to>` (in `help.ts`) renames a theme block in stored content.
  - It works on the local store, and on a deployed site through the API with the deploy token.
  - It writes drafts only and takes one snapshot afterwards.
  - It replaces RFC-0018 §1's store-applied rename map. That map would have been an implicit write on deploy; renames are now explicit, and every other migration is applied at read time (§5).

### 3. The catalog handshake

**Site Worker side.**
- `/__cloudhal/features` (authenticated with `CLOUDHAL_PURGE_TOKEN`, as today) adds `catalog: { version, hash }`.
- A new route on the same token, `GET /__cloudhal/catalog`, returns the manifest. It lives in its own module, because `cloudflare-entry.ts` is 695 lines. It is `no-store`.
- The manifest is built from `CATALOG_VERSION` and the theme's block types, which come from RFC-0050's `virtual:cloudhal/theme-data`. It holds each full `BlockType` as data. Props are plain JSON in the RFC-0015 subset, and the admin checks each one with `checkBlockType` when it arrives.

**Admin side.**
- **Per-binding registry.** The admin builds a registry per site binding from the manifest, with `createBlockRegistry(manifest.blocks)`. Validation, `get_catalog`, `list_block_types`, `/api/sites/:siteId/block-types` and Studio all use that registry.
  - Writes to an attached site are therefore checked against that site's own blocks.
  - This also fixes `siteCatalog` (`content-shared.ts:19-21`), which uses the installation's bundled registry for attached sites today.
  - Studio gets titles and editable text for theme blocks.
- **When the admin asks again.**
  - Confirmations live in isolate memory only (ADR-0012), keyed by binding.
  - The admin asks `/__cloudhal/features` again when a write uses a name missing from the manifest it holds.
  - It refetches the manifest when the hash differs.
  - After an isolate restart it knows nothing, so it treats every binding as `1.0` until it asks.
- **Where the handshake runs.**
  - The Cloudflare and self-host workerd admins probe, through their `SITE` bindings.
  - Node (`cloudhal studio`, `cloudhal mcp`) and the playground pass a `CATALOG_SUPPORTED` constant through `SiteGraphStoreOptions.catalog`, as they already do with `FIELDS_SUPPORTED`.
  - With no site binding at all, the admin refuses components newer than `1.0` (as `siteSupport` does for gates and fields) and checks theme blocks against its own bundle.

**Write rules.** A new async `checkCatalog` runs next to `checkGates` (`pages.ts:54,101`) in the page, entry and site writers. It runs for MCP, REST and Studio writes.
- Only components and sections that this write **adds or changes**, compared with `stored`, are checked. Sites already follow this rule ("only a config that changes is checked", `sites.ts:94`).
- `migrateSurface` runs first.
- `checkComponentSections` gets the `stored` argument too. An unrelated edit never fails because of what is already stored.

| Case | Result |
|---|---|
| A component the site manifest lacks, but a newer catalog has (fixed by deploying the site Worker) | 409 `catalog_unsupported`, like `gates_unsupported` and `fields_unsupported` |
| A newly written name that no registry for this site knows | 422 `unknown_component`, with alternatives |
| A name the site's manifest has | Its props are checked against the manifest's schema |
| Stored components, unchanged by this write | Not checked again; drops report them (§4) |
| Experimental or deprecated components | Saved, with `warnings[]` |
| Writers that carry names in from another node: RFC-0034 cross-site copies, `save_translation` and translation groups, `import_surface` with a foreign A2UI catalog (`surface-interop.ts:241-252,530`, "the store decides") | Kept and reported in `unknownBlocks`, as today |
| The site Worker does not answer | Components newer than `1.0` get 409. Theme blocks get no site check: they are checked against the admin's bundle, and drops catch the rest |

**Push and import.** Push, pull, `import`, `--revert` and snapshot restore do not go through the writers. They get a new `assertCatalog`, called from `checkBundle` (`sync-checks.ts`), and an `assertSnapshotCatalog` for the page bodies that `bodiesToWrite` writes. Both follow `assertFieldTypes` and `assertSnapshotFieldTypes`:
- refused with 409 when the target lacks a built-in that the bundle uses;
- unknown theme names are kept and reported.

**What this amends.**
- RFC-0020 §1 invariant 3 and RFC-0015 §7 (D6): unknown names are still kept, but only when they are stored already or come in through the carry-over writers above. A fresh authoring write gets 422.
- `unknownBlocks` stays in the responses of those writers.

**Refusals name the alternatives.** A 422 or an `invalid_props` refusal lists, as data, the nearest valid names and the allowed props or enum values at the failing pointer. UI SDK's agent errors work this way. `build-eval` measures whether acceptance improves, and the MCP hints cover the new codes.

### 4. Visible drops

**What counts as a drop.** `dropped: { where, id, reason: "unknown" | "props" | "structure" | "removed", issues }[]` covers every place that can lose content silently today:
- surface components (`surfaceTree`);
- component sections and `::` directives (`Block.astro`);
- surface fences in page and entry bodies;
- markdown field values (`value-checks.ts:68`);
- the footer region (RFC-0025 §2).

**Preview and Studio.** Previews draw a labelled placeholder in place. This delivers RFC-0020 §1 invariant 3's promise. Studio shows a banner with a **Repair** action.

**The live site.**
- The dropped node becomes `<template data-ch-dropped="<id>" data-reason="props">`. It carries a reason code only, never issue text.
- The Worker logs one `cloudhal.block_drop` line per node. Lines are de-duplicated per isolate in a module-level set capped at 256 entries.
- `render_page` reports any marker it finds.

**Tools.**
- `list_broken_blocks` (MCP, `content:read`) and `GET /api/sites/:siteId/broken-blocks` list `{ nodeId, where, componentId, component, reason, issues, migratable }`.
- `repair_blocks` (MCP, `content:write`) and `POST /api/sites/:siteId/broken-blocks/repair` apply migrations to the draft. They follow modes and approvals, then take a snapshot, as `autoSnapshot` does. They never publish.
- The MCP tools doc is regenerated with `scripts/mcp-tools-doc.ts`.

**Deploy audit.**
- After `cloudhal deploy`, the CLI calls `POST /api/admin/sites/:siteId/catalog/check` once for each site it serves.
- That route uses the deploy token and runs as actor `operator`.
- It waits until the `features` hash equals the hash the CLI built, then re-checks published nodes and writes an audit row (`catalog.check`, with counts).

**Auto mode.** Pages and the site are never low-risk (`modes.ts:147-153`), so only entries need a rule. `checkAutoPublish` gains `options.drops` (entry ids). It is computed in `publish-gate.ts` by a core-ts helper, like `expiringEntries`, and is checked after `expires` for publishes and releases.

### 5. Migrations at read time, and version stamps

- **`migrateSurface(section, fromVersion)`** is pure and eval-free.
  - It runs everywhere a surface or block is read: `tree.ts:170`, the writers (before `checkCatalog`), `patch_draft` (before its repairs) and `repair_blocks`.
  - It applies the `migrate` entries of `REMOVED`, and renamed props, for every catalog version after the section's own.
- **Stamping.** The store stamps `catalogVersion` on a section only when that section's content changed compared with `stored`, after `migrateSurface` has run, following `#indexSections` (`pages.ts:205-230`).
  - Values that writers send are ignored, except in push and import, which keep them.
  - The field is hidden from the MCP `SECTION` input schema.
  - An unchanged section keeps its old stamp, so its migrations still run.
  - Stamping does not disturb CAS: `nodeHash` hashes the whole node, and `rev` changes on every write anyway.
- **Surface fences in bodies** may carry `catalogVersion` in the fence's info string, for example `{"id":…,"catalog":…,"catalogVersion":"1.0"}`. `parseSurfaceFence` gains a linear pattern check for it.
- **Old data.** A section or fence without `catalogVersion` counts as `UNSTAMPED_VERSION`. `ComponentSection.catalogVersion` is meaningful for built-in block types only; theme blocks carry none.
- **Repairs.**
  - An unknown prop is deleted only after migration, and each deletion is reported.
  - `nearestComponent` never snaps onto a name that `REMOVED` maps to a replacement.

### Contracts: exact diff (hard rules 2 and 3)

```jsonc
// common.schema.json → $defs
"CatalogVersion": { "type": "string", "pattern": "^(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,3})$" }

// section.schema.json → SurfaceSection.properties and ComponentSection.properties (optional, no default)
"catalogVersion": { "$ref": "common.schema.json#/$defs/CatalogVersion" }
```

**New root schema: `catalog-manifest.schema.json`.**
- Required: `schemaVersion` (enum `[1]`), `catalogVersion` (the `$ref` above), `hash` (string, `^[0-9a-f]{64}$`).
- `theme`: `{ name }`.
- `primitives` and `omit`: arrays of strings.
- `blocks`: an array of objects, `additionalProperties: false`. Each has `name`, `title`, `where`, `stability` (an enum) and `props`. `props` is a declared map holding the RFC-0015 props schema, and `checkBlockType` checks it on arrival.

The schema follows the repo's rules: no `null`, no `default`, and no `rev`, because the manifest is not a graph node.

**Fixtures:**
- `fixtures/valid/catalog-manifest/{minimal,theme-blocks,deprecated}.json`
- `fixtures/invalid/catalog-manifest/{extra-key,bad-version,bad-stability}.json`
- a valid section with `catalogVersion`, and an invalid one with `"01.0"`.

### Invariants

1. A release never removes or narrows a stable built-in catalog item without a major bump, and `pnpm check` enforces this.
2. Every drop in §4's list has a placeholder in preview, a marker and a log line on the live site, and a `list_broken_blocks` row.
3. The admin never saves a fresh component that the site's manifest lacks. A write never deletes stored unknowns, and never fails because of sections it does not change.
4. Migrations are pure. They reach the store only through an explicit `repair_blocks` or `blocks rename`, and each takes a snapshot.
5. A built-in and a theme block can never share a new name.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Names and hashes only in the manifest | Small | The admin cannot check attached sites' blocks; Studio has no titles | Full `BlockType` data |
| Prefix theme names in stored content | No collision possible | Breaks D7's portability; rewrites content | Reserve `ch-` for built-ins |
| Last-wins collisions (shadcn) | Simple overrides | The block a page renders depends on load order | Built-in wins at runtime; deploy refuses |
| Re-check every stored section on each write | Strict | One stale component locks the whole page | Check only what changes |
| Stamp every written section | Simple | Skips migrations of unchanged sections | Stamp changed sections only |
| Apply RFC-0018's rename map on deploy | Converges the store | An implicit mass write | Read-time migrations plus explicit rename |
| No live marker; log only | Cleaner HTML | Crawls and `render_page` cannot find drops | A `<template>` marker with a reason code |

## Compatibility & migration

- **Contracts.** The changes are additive: one `$def`, one optional field and one root schema, generated with `pnpm gen`. Old data counts as `1.0`.
- **Old site Workers** do not report `catalog`. The admin treats them as `1.0`, so writes that use only today's catalog work as before.
- **Attached sites** gain validation of their own blocks. Writes that were kept unchecked before are now checked against the site's manifest.
- **Themes.** Every existing theme name, including `testimonial` and every fixture's names, stays valid. A theme that uses a `ch-` name is told at deploy to run `blocks rename`.
- **ADR-0030** gets a follow-up ADR, because "Names are global" is narrowed by the `ch-` reservation. RFC-0018 §1's rename map is amended (§2).
- **Changesets** for `@cloudhal/core-ts`, `astro-renderer`, `cloudflare`, `mcp-server`, `agent-runtime`, `api`, `cli` and `core-contracts`. The 422 for fresh unknown names changes behaviour, so it ships as a `minor`.

| Phase | Work | Depends on | Acceptance |
|---|---|---|---|
| A | Metadata module, `CATALOG_VERSION`, golden file and compat gate, prompt tiers, `info` field | RFC-0049 A | Every entry has `since` and `stability`; removing a prop or lowering a limit fails `pnpm check` |
| B | Name checks, runtime collision fallback, `blocks rename`, `doctor` code | RFC-0049 A | A theme `ch-foo` is refused at deploy and in dev; a runtime collision draws the built-in and logs; frozen fixtures pass |
| C | `dropped[]` everywhere in §4's list, placeholders, live marker and log, `migrateSurface`, stamping | none | Invalid-prop fixtures (surface, block, fence, field, footer) show in-place placeholders in preview and only the marker live |
| D | Schemas, manifest route, per-binding registry, `checkCatalog` and the bundle asserts, refusals with alternatives, Studio on the site registry | RFC-0050 D | An attached site's block is checked against its manifest; an old site Worker gives 409; a fresh unknown name gives 422 with alternatives; an unrelated edit on a page with a stale component succeeds; `build-eval` does not regress |
| E | `list_broken_blocks`, `repair_blocks`, REST routes, deploy audit, `options.drops`, Studio health panel | C, D | End to end on sqlite and D1 |

**Rollback.** Phases A–C are additive. Until the next minor, one flag turns D's 422 back into "keep and report".

## Security & policy impact

- **New tools and routes.** `list_broken_blocks` and its REST route use `content:read`. `repair_blocks` and its REST route use `content:write`, and go through modes and approvals. The audit route uses the deploy token, as the operator.
- **The manifest route** shares the `features` token and is `no-store`. It exposes block definitions only, the same data that `list_block_types` already serves.
- **The live marker** carries no issue text, so props are never echoed into public HTML.
- **Auto mode.** An entry publish that would leave drops in place loses its low-risk status.

## Open questions

1. **Should the 422 for fresh unknown names apply to every writer, or to MCP only?** Recommendation: every authoring writer. Studio reads the site registry, so it knows every name. The carry-over writers in §3 stay exempt.
2. **Keep the live marker, or leave nothing in public HTML?** Recommendation: keep it.
3. **Should the golden file be committed and refreshed by the `version-script`, or derived from the last release tag in CI?** Recommendation: committed, like RFC-0049's starter index.
4. **Should theme blocks get stability tiers?** Recommendation: yes, optional, defaulting to `stable`, and tagged in `catalogPrompt`.

## Decisions (2026-12-04)

The owner (Halil) accepted this RFC on 2026-12-04 with the recommended answers ("Yes, accept it"). So:

1. **The 422 for fresh unknown names applies to every authoring writer**: MCP, REST and Studio. The carry-over writers in §3 keep today's keep-and-report behaviour: RFC-0034 cross-site copies, `save_translation` and translation groups, and `import_surface` with a foreign catalog.
2. **The live marker stays.** It is `<template data-ch-dropped data-reason>`, carrying a reason code only.
3. **`packages/core-ts/catalog-golden.json` is committed.** RFC-0049's root `version-script` refreshes it, as it does the starter index.
4. **Theme blocks may declare a stability tier.** It is optional, defaults to `stable`, and is tagged in `catalogPrompt`.
