# ADR-0052: Block names: `ch-` reserved for built-ins, the built-in wins at runtime, and an explicit `cloudhal blocks rename` in place of a store-applied rename map

- Status: Accepted (2026-12-05, by Halil), with the choices as implemented; see "Owner's answers" under Consequences.
- Date: 2026-12-05. Lands with RFC-0051 rollout phase B.
- Related:
  - RFC-0051 §2 and ADR-0051 decision 3, which this ADR makes concrete.
  - ADR-0030 / RFC-0015: narrows "Names are global" (one namespace, duplicates are a deploy error).
  - RFC-0018 §1: amends "Keys are public API": a theme's rename map no longer covers block type names.
  - RFC-0049 / ADR-0049: `doctor` codes and `--json`. RFC-0041 §6: the operator-only field operations route, the pattern for the remote route.
- Sources:
  - `packages/core-ts/src/blocks.ts` (`BLOCK_NAME`, `BUILT_IN_BLOCK_TYPES`, `createBlockRegistry`), `src/surfaces/catalog/index.ts` (`PRIMITIVES`), `src/directives.ts` (`parseOpening`, the container close rule).
  - `packages/astro-renderer/src/blocks.ts` and `Block.astro`, `Body.astro`, `Surface.astro` (theme components by name); `packages/cloudflare/src/admin-worker.ts` (the registry once per isolate).
  - `packages/cli/src/blocks.ts`, `src/commands/deploy.ts`, `deploy/prepare.ts`, `astro.ts` (where a theme's types load).
  - `packages/api/src/scopes.ts` (default-deny route table), `src/routes/admin.ts` (deployment-token router).

## Context

ADR-0030 put built-in and theme block types in one global namespace and made a duplicate a deploy error. At runtime `createBlockRegistry` threw on the same duplicate, so a new built-in whose name a theme already used would have taken down every render and the admin of that site. ADR-0051 decided the cure (frozen lowercase built-ins, `ch-` for new ones, built-in wins at runtime, an explicit rename); this ADR records how it is enforced and what the rename touches.

## Decision

1. **The reservation.**
   - `callout`, `button`, `embed` and `faq` are frozen (`FROZEN_BUILT_IN_BLOCKS` in `@cloudhal/core-ts/block-names`). Every other built-in is named `ch-<name>`; a core-ts test fails on a new lowercase built-in without the prefix.
   - A theme block named `ch-*` (`block_name_reserved`) or named like a built-in (`block_name_built_in`) is an error in `cloudhal deploy` (before anything is provisioned, and again in the build) and in `cloudhal dev` (before Astro starts). The message names `cloudhal blocks rename`.
   - A theme name equal to a lowercased primitive (`card` beside `Card`) is the `doctor` warning `block_name_shadows_primitive`. It never fails a deploy; the frozen four are exempt. A test checks primitive names against the starter's and the fixture themes' block names.
   - `checkBlockType` is unchanged: the runtime never refuses a theme for its names.
2. **Runtime collisions.**
   - `createBlockRegistry` no longer throws when a theme declares a built-in's name. The built-in's type wins, and the registry logs one line: `{"event":"cloudhal.block_name_conflict","names":[…],"drawn":"built-in","fix":…}` through `console.warn` (Worker-safe, no Node import). Two theme types with one name still throw: that is the theme's own bug.
   - The renderer drops a theme component whose declared type was shadowed (`themeComponents`), so the built-in's component draws the built-in's props. A theme component that only restyles a built-in, without declaring a type, still applies (ADR-0030).
3. **`cloudhal blocks rename <from> <to> [--dry-run] [--remote]`.**
   - It renames one theme block type in the stored drafts: component sections (`type`, and markdown inside props), surface sections and the footer region (`component`, and markdown inside props and data), richText sections, entry bodies and markdown field values (`::`/`:::` directive opening lines and ```` ```surface ```` fence components).
   - The markdown pass is one linear scan over lines. Containers are renamed only when they close by the directive parser's rule; fenced code is skipped. A use behind a quote or list marker is left as written and reported (`leftovers`), and the command exits 1 so it is not missed.
   - Writes go through the store's writers (CAS on `rev`, their atomic batches). A node another writer changed meanwhile is skipped and reported. Nothing is published. One snapshot (`reason: "manual"`, `metadata["cloudhal.migration"] = "0051-block-rename"`) follows the last write; a call that runs out of budget answers `done: false` and the CLI calls again with `continued: true`, so a long rename still takes one snapshot.
   - Refused: a built-in or primitive on either side, a `ch-` target, `from === to`, and a `to` the theme does not declare. `from` may be a `ch-` name (that is the case it exists for) unless it has since become a built-in.
   - `--remote` calls `POST /api/admin/sites/:siteId/blocks/rename` with the deployment token. It is declared `deploy-token` in `ROUTE_SCOPES`, acts as the operator, and the playground denies it with the rest of `/api/admin/*`. No person or agent route exists. The deployed theme's registry decides `to`, so the renamed type is deployed first.
4. **RFC-0018 §1** keeps rename maps for setting, style and prop keys. Block type names leave it: they move only by the explicit command, never as a write on deploy.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Keep the runtime throw | One rule everywhere | A new built-in breaks live sites | Built-in wins, logged |
| Theme wins at runtime | The theme's look survives | Stored built-in content is validated against the theme's schema | Built-in wins; deploy refuses |
| Name checks in `checkBlockType` | One place | A runtime refusal is an outage | CLI checks only |
| Rename on deploy from a map | No extra command | An implicit mass write; nothing to review first | Explicit command, drafts, one snapshot |
| Rename with a markdown AST | Reaches quotes and lists | Re-serializing rewrites the author's markdown; the directive parser is not linear on hostile input | Line pass plus reported leftovers |
| Let `to` be undeclared | Rename before the theme changes | Drafts fail validation on the next save | `to` must be declared |

## Consequences

**Positive.**
- A new `ch-` built-in can never break a theme, and a pre-existing clash degrades to the built-in with a log line instead of an error page.
- Renames are reviewable: a dry run, drafts only, one snapshot to diff and roll back.

**Negative.**
- Content a theme rendered with its own colliding type draws as the built-in until the theme renames its type and runs the rename.
- The rename changes content hashes, so translations of renamed nodes show as "source changed".

**Risks.**
- Snapshots, release-pinned versions and pending body proposals keep the old name; restoring one brings it back (it then draws as dropped, ADR-0051 decision 6).
- Directives behind a quote or list marker, and HTML bodies, are not rewritten.

**Owner's answers (2026-12-05).** The owner accepted the phase B choices as implemented:
- Only `deploy` and `dev` refuse a `ch-` or built-in theme name; `studio`, `mcp` and `info` load the theme, draw the built-in and log.
- `ch-` names are reported by deploy and dev, not by `doctor`; `doctor` adds only `block_name_shadows_primitive`.
- The rename reaches stored drafts only, not snapshots, release-pinned versions or pending proposals.
- `to` must already be a non-built-in type of the theme (with `--remote`, of the deployed theme), and the remote route is the operator's only.
