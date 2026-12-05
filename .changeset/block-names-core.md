---
"@cloudhal/core-ts": minor
---

Block names (RFC-0051 §2, ADR-0052). `createBlockRegistry` no longer throws when a theme declares a built-in's name: the built-in wins and the registry logs one `cloudhal.block_name_conflict` line (JSON through `console.warn`). Two theme types with one name still throw.

- New subpath `@cloudhal/core-ts/block-names`: `FROZEN_BUILT_IN_BLOCKS` (`callout`, `button`, `embed`, `faq`), `RESERVED_BLOCK_PREFIX` (`ch-`, for every new built-in), `isReservedBlockName`, `isBuiltInBlock`, `isPrimitiveName`, `shadowedPrimitive`, `themeBlockNameProblems` (errors `block_name_reserved`, `block_name_built_in`; warning `block_name_shadows_primitive`) and `blockRenameRefusal`.
- `renameBlockType(store, siteId, { from, to, actor, dryRun?, continued?, budget? })` renames a theme block type in the stored drafts: component sections, page surfaces and the footer region, `::`/`:::` directives and ```` ```surface ```` fence components in richText sections, entry bodies and markdown field values and props. It writes through the store's writers (drafts only, CAS), skips a node changed meanwhile, counts uses behind a quote or list marker as `leftovers`, answers `done: false` when its budget runs out, and takes one snapshot after the last write. New invariant code `block_rename_refused`.
- `parseOpening` is exported from `directives.ts`.
