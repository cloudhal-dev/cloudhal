/**
 * The editor's block marks from the host (RFC-0058 phase E): Follow's `reveal` (`useRevealBlock`)
 * and "changed since your last visit"'s `changed` (`changed-blocks.ts`). With `changed` the rich
 * editor gets the plugin, which is handed the host's set whenever it changes, and cleared (and
 * removed) when the host stops passing it.
 */
import type { Editor } from "@tiptap/core";
import { useEffect } from "react";
import { changedBlocksPlugin, changedKey, setChanged } from "./changed-blocks.ts";
import type { ChangedBlocks, MarkdownEditorProps } from "./types.ts";
import { useRevealBlock } from "./useRevealBlock.ts";

const ready = (editor: Editor | null): editor is Editor =>
  editor !== null && !editor.isDestroyed && changedKey.getState(editor.state) !== undefined;

export function useChangedBlocks(editor: Editor | null, changed: ChangedBlocks | undefined): void {
  const on = changed !== undefined;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !on) return;
    editor.registerPlugin(changedBlocksPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(changedKey);
    };
  }, [editor, on]);

  // A new set (by content, not identity) is handed over once.
  const key = changed ? JSON.stringify(changed) : undefined;
  useEffect(() => {
    if (key === undefined || !ready(editor)) return;
    editor.view.dispatch(setChanged(editor.state.tr, JSON.parse(key) as ChangedBlocks));
  }, [editor, key]);
}

/** Every block mark `MarkdownEditor` takes from its host. */
export function useBlockMarks(
  editor: Editor | null,
  props: Pick<MarkdownEditorProps, "reveal" | "changed">,
): void {
  useRevealBlock(editor, props.reveal);
  useChangedBlocks(editor, props.changed);
}
