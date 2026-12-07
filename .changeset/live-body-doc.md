---
"@cloudhal/core-ts": minor
---

`@cloudhal/core-ts/body-doc` (RFC-0058 phase 0): the body editor's Tiptap schema and Markdown codec without React, so a server can load, check and save a body with the editor's own rules. Top-level blocks carry the store's block id (`blockId`), `stepBlocks` maps a step to the blocks it touches, and `replaceBlockSteps` turns a block rewrite into the smallest step. The collab core for live bodies is here too, not yet used by any room: `rebaseBatch` (the room's rebase, equal to ProseMirror's `rebaseSteps` with a refused suffix), `BodyAuthority` (orders, rebases, checks and commits batches; idempotent by `batchId`) and `CommitClient` (one batch in flight, replaced by the batch as committed). `@cloudhal/ui/editor` now extends these nodes with its views; its exports are unchanged.
