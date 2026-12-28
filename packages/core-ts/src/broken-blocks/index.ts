/**
 * RFC-0051 §4 "Tools": the site's broken blocks, listed (`list_broken_blocks`) and repaired
 * (`repair_blocks`), and the deploy audit's count of the published ones.
 *
 * - **What is judged** (`judge.ts`, `list.ts`): every place §4 lists, against the site's catalog
 *   (`siteCatalogOf`, the site Worker's manifest on an admin Worker), with the renderer's drop
 *   rules. A site whose Worker gave the admin no confirmed manifest is not judged on its theme's
 *   block names.
 * - **Which state.** The draft by default: it is what people and agents edit and what a repair
 *   writes, and the next publish takes it live. `published` reads the live snapshot instead (what
 *   visitors get now; the deploy audit counts those).
 * - **Paging** by node (`source.ts`): `limit` nodes per call (default 100, at most
 *   `BROKEN_BLOCKS_PAGE_LIMIT`), `nextCursor` while more remain.
 * - **Repairs** (`repair.ts`, `repair-nodes.ts`) go to the draft only, through the store's writers: one CAS on the
 *   revision read per node, in the store's atomic batch (no interactive transaction), with every
 *   write check. A node changed meanwhile, held by a release or refused by a check is skipped and
 *   reported. Markdown is never rewritten. A call writes at most `REPAIR_BLOCKS_MAX_WRITES` nodes
 *   (#924) and answers `nextCursor` at the first node left. One snapshot follows the call's writes; nothing is
 *   published. Invariant 4: this and `blocks rename` are the only ways migrations reach the store.
 */
export {
  checkPublishedBlocks,
  droppingEntries,
  entriesWithDrops,
  PUBLISHED_CHECK_CAP,
  type PublishedBlocksCounts,
} from "./audit.ts";
export {
  type BrokenBlock,
  type BrokenNodeKind,
  entryBrokenBlocks,
  type Judge,
  markdownFieldValues,
  pageBrokenBlocks,
  sectionDrops,
  siteBrokenBlocks,
} from "./judge.ts";
export {
  BROKEN_BLOCKS_MAX_IDS,
  BROKEN_BLOCKS_PAGE_LIMIT,
  type BrokenBlocksPage,
  type BrokenBlocksQuery,
  judgeFor,
  listBrokenBlocks,
} from "./list.ts";
export { repairSection, type SectionRepair } from "./repair.ts";
export {
  REPAIR_BLOCKS_MAX_WRITES,
  REPAIR_BLOCKS_MIGRATION,
  type RepairBlocksOptions,
  type RepairBlocksResult,
  type RepairedNode,
  repairBrokenBlocks,
} from "./repair-nodes.ts";
export type { BrokenBlocksState } from "./source.ts";
