/**
 * @cloudhal/core-ts/body-doc — a markdown body as a ProseMirror document, without React
 * (RFC-0058 §4, phase 0): the editor's schema and Markdown codec, steps mapped to the store's
 * block ids, and the room's collab core (rebase, authority, commit-based client). Worker-safe.
 */
export {
  blockIdsOf,
  replaceBlockSteps,
  type StepBlocks,
  stepBlocks,
  stepRange,
  withBlockIds,
} from "./blocks.ts";
export {
  compactTable,
  createMarkdownCodec,
  type LoadedMarkdown,
  type MarkdownCodec,
} from "./codec.ts";
export {
  type AuthorityOptions,
  type BatchAnswer,
  BodyAuthority,
  type CommittedStep,
  type StepBatch,
} from "./collab/authority.ts";
export {
  type ClientStats,
  CommitClient,
  type CommitClientOptions,
  type Committed,
} from "./collab/client.ts";
export {
  type LocalRebase,
  type Rebaseable,
  type RebasedBatch,
  rebaseable,
  rebaseBatch,
  rebaseLocal,
} from "./collab/rebase.ts";
export {
  isLossy,
  type MarkdownUnit,
  mergeBlocks,
  type SplitMarkdown,
  splitMarkdown,
} from "./merge.ts";
export {
  allowedHref,
  BlockIds,
  type BodyNodeOverrides,
  bodyExtensions,
  bodySchema,
  DirectiveContainerNode,
  DirectiveLeafNode,
  SourceBlockNode,
  TOP_LEVEL_TYPES,
} from "./schema.ts";
