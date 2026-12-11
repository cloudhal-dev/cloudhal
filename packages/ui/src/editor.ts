/**
 * @cloudhal/ui/editor — the markdown body editor (RFC-0014 phase 1). A separate entry so screens
 * that never edit a body don't load Tiptap and ProseMirror; Studio imports it lazily.
 */

export {
  createMarkdownCodec,
  isLossy,
  type MarkdownCodec,
  mergeBlocks,
  splitMarkdown,
} from "@cloudhal/core-ts/body-doc";
export {
  CHANGED_CLASS,
  changedBlocksPlugin,
  changedKey,
  setChanged,
} from "./blocks/editor/changed-blocks.ts";
export {
  DirectiveContainer,
  type DirectiveLabels,
  DirectiveLeaf,
  type EditorBlocks,
} from "./blocks/editor/directives.tsx";
export { allowedHref, editorExtensions } from "./blocks/editor/extensions.tsx";
export {
  EditorLiveBody,
  type LiveBodyHost,
  type LiveBodyPort,
  type LiveBodyRefusal,
  type LiveBodyStatus,
  type LiveCommittedFrame,
  REFUSED_MARK_MS,
} from "./blocks/editor/live-body.ts";
export { liveBodyKey, liveBodyPlugin } from "./blocks/editor/live-body-plugin.ts";
export { STEP_BYTES, splitOversized } from "./blocks/editor/live-body-split.ts";
export {
  blockAt,
  HEAT_LEVELS,
  type LiveCaret,
  type LiveCaretRange,
  type LiveCaretsOptions,
  type LiveGutterRow,
  liveCaretsKey,
  liveCaretsPlugin,
  topBlocks,
} from "./blocks/editor/live-carets.ts";
export {
  type BlockRect,
  type BlockViewport,
  viewportIds,
  viewportOf,
  visibleBlocks,
} from "./blocks/editor/live-viewport.ts";
export {
  REVEAL_CLASS,
  REVEAL_MS,
  revealKey,
  revealPlugin,
  revealTarget,
} from "./blocks/editor/reveal-block.ts";
export { filterSlashItems, type SlashItem } from "./blocks/editor/slash.ts";
export {
  type AiSelection,
  type ChangedBlocks,
  type LiveCaretsHost,
  looksLikeMarkdown,
  MarkdownEditor,
  type MarkdownEditorLabels,
  type MarkdownEditorMode,
  type MarkdownEditorProps,
  type OutlineEntry,
  outlineOf,
  type PickedImage,
  pasteMarkdown,
  type RevealRequest,
  selectionBlocks,
} from "./blocks/MarkdownEditor.tsx";
