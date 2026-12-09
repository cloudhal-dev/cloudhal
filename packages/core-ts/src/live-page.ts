/**
 * `@cloudhal/core-ts/live-page`: RFC-0058 §4's page patches for a live client (Studio's page
 * editor), without the room core, its validators or the catalog: the difference between two drafts
 * as JSON Patch by id (`pageDiff`, as a room turns a whole-page save into a patch), the patch
 * applied (`applyPatch`), and a stale batch rebased by id onto a newer draft (`rebaseOps` over the
 * drafts' shapes and what changed between them), as the room's sequencer does; and an actor's
 * fixed colour (`actorColor`), for an agent the room does not show right now (a page proposal's,
 * phase C6b). Pure and browser-safe.
 */
export { actorColor } from "./live/color.ts";
export { type PageDiff, pageDiff } from "./live/page-diff.ts";
export { type RebaseResult, rebaseOps } from "./live/page-rebase.ts";
export { type PageShape, shapeOf, structureChanges } from "./live/page-shape.ts";
export { applyPatch, PatchError, type PatchOp } from "./surfaces/patch/json-patch.ts";
