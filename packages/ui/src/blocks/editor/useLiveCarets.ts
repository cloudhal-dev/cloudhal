/**
 * The editor's side of others' carets (RFC-0058 §8, phase D6): with the host's `carets`, the
 * mounted rich editor gets `live-carets.ts`'s plugin, each new `members` list goes to it, and the
 * person's caret and viewport go back to the host. Returns the gutter's rows.
 */
import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { type LiveGutterRow, liveCaretsKey, liveCaretsPlugin } from "./live-carets.ts";
import type { LiveCaretsHost } from "./types.ts";

const NONE: readonly LiveGutterRow[] = [];

export function useLiveCarets(
  editor: Editor | null,
  carets: LiveCaretsHost | undefined,
): readonly LiveGutterRow[] {
  const host = useRef(carets);
  host.current = carets;
  const on = carets !== undefined;
  const [rows, setRows] = useState<readonly LiveGutterRow[]>(NONE);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !on) return;
    editor.registerPlugin(
      liveCaretsPlugin({
        onCaret: (at) => host.current?.report(at),
        onViewport: (v) => host.current?.viewport(v),
        onLayout: setRows,
      }),
    );
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(liveCaretsKey);
      host.current?.viewport(undefined);
      setRows(NONE);
    };
  }, [editor, on]);

  const members = carets?.members;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !on || !members) return;
    if (!liveCaretsKey.getState(editor.state)) return;
    const tr = editor.state.tr
      .setMeta(liveCaretsKey, { kind: "set", members })
      .setMeta("addToHistory", false);
    editor.view.dispatch(tr);
  }, [editor, members, on]);

  return on ? rows : NONE;
}
