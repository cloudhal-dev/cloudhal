/**
 * @cloudhal/core-ts/body-doc — a markdown body as a ProseMirror document, without React
 * (RFC-0058 §4, phase 0): the editor's schema and Markdown codec, steps mapped to the store's
 * block ids, and the room's collab core (rebase, authority, commit-based client; phase D2: the
 * checks, policy hook, fairness, checkpoints, outside writes and agents' ops). Worker-safe.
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
  bodyCodec,
  compactTable,
  createMarkdownCodec,
  type LoadedMarkdown,
  type MarkdownCodec,
} from "./codec.ts";
export {
  type AgentBlocks,
  agentBatch,
  agentBlocks,
  agentNameSteps,
  type BodyOpInput,
  BodyStepError,
  bodyOpSteps,
} from "./collab/agent-ops.ts";
export {
  type AuthorityOptions,
  type BatchAnswer,
  type BatchFrom,
  BodyAuthority,
  type BodyPolicy,
  type CommittedStep,
  type LoggedBatch,
  type PolicyAnswer,
  type PolicyInput,
  type PolicyStep,
  type StepBatch,
} from "./collab/authority.ts";
export { type ChangedBlocks, changedBlocks } from "./collab/changed.ts";
export type { BodyCheckpoint, CheckpointBlock } from "./collab/checkpoint.ts";
export { BodyChecks, type BodyLimits, type CheckCode } from "./collab/checks.ts";
export {
  type ClientRebase,
  type ClientStats,
  CommitClient,
  type CommitClientOptions,
  type Committed,
} from "./collab/client.ts";
export {
  type ExternalContext,
  type ExternalSteps,
  type ExternalWrite,
  externalSteps,
  receiveExternal,
} from "./collab/external.ts";
export { RefusalStreaks } from "./collab/fairness.ts";
export {
  BODY_MAX_BLOCKS,
  BODY_MAX_CHARS,
  freshBodyVersion,
  MAX_BATCH_BYTES,
  MAX_BATCH_STEPS,
  REFUSAL_STREAK,
} from "./collab/limits.ts";
export { type LoadBody, loadBodyAuthority } from "./collab/load.ts";
export { nameSteps } from "./collab/naming.ts";
export type { BlockProvenance } from "./collab/provenance.ts";
export {
  type AcceptStep,
  type LocalRebase,
  type Rebaseable,
  type RebasedBatch,
  rebaseable,
  rebaseBatch,
  rebaseLocal,
} from "./collab/rebase.ts";
export { type BatchLimits, batchLength } from "./collab/split.ts";
export { stepsFromJSON } from "./collab/steps-json.ts";
export {
  isLossy,
  type MarkdownUnit,
  mergeBlocks,
  type SplitMarkdown,
  splitMarkdown,
} from "./merge.ts";
export { blockPlaces } from "./places.ts";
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
