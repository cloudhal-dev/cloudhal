/** The markdown editor's public types: labels, props, the AI selection, picked images. */
import type { ReactNode } from "react";
import type { PresenceStackProps } from "../PresenceStack.tsx";
import type { EditorBlocks } from "./directives.tsx";
import type { LiveBodyHost } from "./live-body.ts";
import type { LiveCaret, LiveCaretRange } from "./live-carets.ts";
import type { BlockViewport } from "./live-viewport.ts";

/** Every word the editor shows; Studio passes them through `useT()`. */
export interface MarkdownEditorLabels {
  /** Mode switch. */
  rich: string;
  markdown: string;
  /** Accessible name of the formatting toolbar. */
  toolbar: string;
  bold: string;
  italic: string;
  strike: string;
  code: string;
  heading2: string;
  heading3: string;
  bulletList: string;
  orderedList: string;
  taskList: string;
  quote: string;
  codeBlock: string;
  table: string;
  rule: string;
  link: string;
  undo: string;
  redo: string;
  /** Link popover. */
  linkTitle: string;
  linkUrl: string;
  linkApply: string;
  linkRemove: string;
  linkInvalid: string;
  /** Toolbar and slash menu: insert an image from the media library. */
  image: string;
  /** Slash menu: a plain paragraph. */
  paragraph: string;
  /** Slash menu's accessible name, e.g. "Insert block". */
  insertMenu: string;
  /** Slash menu with nothing matching what was typed. */
  noMatches: string;
  /** Accessible name of the toolbar that follows a selection. */
  selectionToolbar: string;
  /** Blocks kept exactly as written. */
  sourceBadge: string;
  sourceHint: string;
  /** Source block's button that opens it in Markdown mode. */
  editSource: string;
  /** A drawn ```surface (with `previewSource`): the preview's name, and its code toggles. */
  surfacePreview?: string;
  showCode?: string;
  hideCode?: string;
  /** The headings popover: its button and title, e.g. "Outline". */
  outline: string;
  /** No headings in the body yet. */
  outlineEmpty: string;
  /** A heading more than one level below the one before it (H2 → H4). */
  outlineSkipped: string;
  /** An H1 in the body: the title is already the page's H1. */
  outlineExtraH1: string;
  /** The selection toolbar's AI button (shown only with `onAskAi`), e.g. "Ask AI". */
  askAi?: string;
  /**
   * Focus mode (shown only with these): the button that opens it ("Focus"), the one that leaves
   * ("Leave focus mode"), the spotlight switch ("Spotlight"), and the shortcut as the person's
   * keyboard writes it ("Ctrl+Shift+\\").
   */
  focus?: string;
  focusExit?: string;
  spotlight?: string;
  focusShortcut?: string;
}

/**
 * The blocks a selection touches, for the host's AI commands (RFC-0016): their markdown, and a way
 * to put new markdown in their place.
 */
export interface AiSelection {
  /** The whole top-level blocks the selection touches, as markdown. */
  markdown: string;
  /**
   * Replaces those blocks with `markdown` (one undo step). False, and nothing changed, when the
   * blocks were edited since they were read.
   */
  replace: (markdown: string) => boolean;
}

/** An image chosen in the host's media picker. */
export interface PickedImage {
  /** Stored as is: `asset:<id>` for library media, or an address. */
  src: string;
  /** Empty lets the site use the library's alt text for `asset:` images. */
  alt?: string;
}

export type MarkdownEditorMode = "rich" | "markdown";

export interface MarkdownEditorProps {
  /** The markdown body. */
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of the editing area (e.g. "Body"). */
  label: string;
  labels: MarkdownEditorLabels;
  placeholder?: string;
  /** Shows `asset:` images (returns the media URL; `undefined` hides the image). */
  resolveSrc?: (src: string) => string | undefined;
  /** Starting mode (default `rich`). */
  defaultMode?: MarkdownEditorMode;
  /** Minimum height of the editing area. */
  size?: "sm" | "base";
  readOnly?: boolean;
  className?: string;
  /** Opens the host's media picker; resolves with the image, or `undefined` when cancelled. */
  onPickImage?: () => Promise<PickedImage | undefined>;
  /** UI language, for matching slash-menu words (Turkish İ/ı). */
  locale?: string;
  /**
   * In-editor AI (RFC-0016): the selection toolbar gets `labels.askAi`, which hands the selected
   * blocks to the host. The host shows the result and calls `replace` if the person accepts it.
   */
  onAskAi?: (selection: AiSelection) => void;
  /**
   * Typed blocks (RFC-0015): the body block types, offered in the `/` menu and edited through
   * their generated forms. Without it, directives still load and save unchanged.
   */
  blocks?: EditorBlocks;
  /** Shown in focus mode's top bar: the host's save state and Save button, so they stay at hand. */
  focusActions?: ReactNode;
  /**
   * Draws a ```surface source block as the site would: resolves with a whole HTML document (shown
   * in a frame without scripts), or `undefined` to show only its code.
   */
  previewSource?: (markdown: string) => Promise<string | undefined>;
  /**
   * A live body (RFC-0058 phase D5): the editor edits through the host's room (steps up, others'
   * steps down, its own undo) instead of handing `onChange` a body to save. `onChange` still
   * reports the markdown as it is. Without it the editor works as before.
   */
  live?: LiveBodyHost;
  /**
   * Others in a live body (RFC-0058 phase D6): their carets, selections, the blocks agents work in
   * and a gutter of who is in which block; the person's own caret and viewport go back to the host.
   */
  carets?: LiveCaretsHost;
  /**
   * Scroll the rich editor to a top-level block and outline it for a moment (RFC-0058 phase E's
   * Follow). A new `nonce` asks again, even for the same block.
   */
  reveal?: RevealRequest;
  /**
   * Top-level blocks to mark as changed in the rich editor (RFC-0058 phase E5, "changed since your
   * last visit"): a gutter mark and an accessible description, never in the document or history.
   */
  changed?: ChangedBlocks;
}

/** The blocks `MarkdownEditorProps.changed` marks, and the words a marked block carries. */
export interface ChangedBlocks {
  /** Each found as a reveal is: by stored `blockId`, else by `index`. */
  blocks: readonly Pick<RevealRequest, "blockId" | "index">[];
  /**
   * How many top-level blocks the host counted: places hold only while the document has as many.
   * Without it places are taken as they are when the set arrives.
   */
  count?: number;
  /** A marked block's accessible description, e.g. "Changed since your last visit". */
  label: string;
}

/**
 * Which top-level block to reveal: the one whose stored `blockId` is `blockId`, else (no id, or an
 * id the document does not hold) the one at `index`. Neither found: nothing happens.
 */
export interface RevealRequest {
  blockId?: string;
  index?: number;
  /** Changes with every request; the same block is revealed again for a new one. */
  nonce: number;
}

/** The host of others' carets (Studio's live room). Every word comes from it. */
export interface LiveCaretsHost {
  /** Everyone else in the body (a new array when it changes). */
  members: readonly LiveCaret[];
  /** The person's caret moved while the editor has focus: its block (when stored) and range. */
  report(at: { block?: string; range: LiveCaretRange }): void;
  /** The blocks the person can see changed (`undefined`: none, or the editor is hidden). */
  viewport(viewport: BlockViewport | undefined): void;
  /** A gutter row's accessible name ("In this block"). */
  gutterLabel: string;
  /** The gutter's "+n" chip's words. */
  more: PresenceStackProps["more"];
  /** Makes the gutter's chips buttons (`PresenceStack`'s `onSelect`). */
  onSelect?: PresenceStackProps["onSelect"];
}
