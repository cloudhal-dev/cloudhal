/**
 * The rich editor on a live body (RFC-0058 §8, phase D5): with the host's `live`, a mounted editor
 * makes its `EditorLiveBody` port and hands it to the host until it unmounts or `live` goes (the
 * editor then keeps its document and the host saves over REST again).
 *
 * Markdown mode on a live body: what the person changes in the source goes to the rich editor as
 * steps over the blocks it changed (`applyMarkdown`, compared with the text the change was made on,
 * so others' steps that reached the rich editor meanwhile are kept), and is sent from there. A
 * change to a block someone else changed meanwhile is left out and reported (`conflict`); the
 * source then shows the body as it is.
 */
import type { LoadedMarkdown, MarkdownCodec } from "@cloudhal/core-ts/body-doc";
import type { Editor, JSONContent } from "@tiptap/core";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { EditorLiveBody, type LiveBodyHost } from "./live-body.ts";

export interface LiveBodyBinding {
  /** The port while the editor edits live (it has begun), else `undefined`. */
  port: () => EditorLiveBody | undefined;
  /** Markdown mode's change, in place of `onChange` (REST mode: passed on as it is). */
  onSource: (value: string, before?: () => string) => void;
}

export function useLiveBody(o: {
  editor: Editor | null;
  live: LiveBodyHost | undefined;
  codec: MarkdownCodec;
  /** The editor's `value`: one from outside is loaded again (REST) or applied as steps (live). */
  value: string;
  /** What the editor was loaded from: as the codec read it, and as markdown. */
  loaded: RefObject<LoadedMarkdown>;
  loadedValue: RefObject<string>;
  /** The markdown the editor last emitted (`onChange`). */
  emitted: RefObject<string>;
  onChange: (value: string) => void;
}): LiveBodyBinding {
  const { editor, live, codec, value, loaded, loadedValue: loadedText, emitted } = o;
  const portRef = useRef<EditorLiveBody | undefined>(undefined);
  const onChangeRef = useRef(o.onChange);
  onChangeRef.current = o.onChange;

  useEffect(() => {
    if (!editor || editor.isDestroyed || !live) return;
    const port = new EditorLiveBody({
      editor,
      host: live,
      codec,
      loaded: () => loadedText.current,
    });
    portRef.current = port;
    const off = live.connect(port);
    return () => {
      off();
      port.end();
      if (portRef.current === port) portRef.current = undefined;
    };
  }, [editor, live, codec, loadedText]);

  const port = useCallback(() => (portRef.current?.status() ? portRef.current : undefined), []);

  const onSource = useCallback(
    (value: string, before?: () => string) => {
      const p = port();
      if (!p || !editor) {
        onChangeRef.current(value);
        return;
      }
      // The source caught up with the rich editor (its own `value` came back): nothing to apply.
      if (value === emitted.current) return;
      const base = before?.() ?? emitted.current;
      const placed = p.applyMarkdown(base, value);
      // The person's text as typed while the source showed the body as it was; otherwise (others'
      // steps came in between, or part was left out) the body as it now is.
      const next =
        placed && base === emitted.current
          ? value
          : codec.save(editor.getJSON() as JSONContent, loaded.current.base);
      emitted.current = next;
      onChangeRef.current(next);
    },
    [port, editor, emitted, codec, loaded],
  );

  useEffect(() => {
    if (!editor || value === emitted.current) return;
    // On a live body a value from outside is the person's change, made over the blocks it touches.
    const p = port();
    if (p) {
      p.applyMarkdown(emitted.current, value);
      emitted.current = value;
      return;
    }
    loaded.current = codec.load(value);
    loadedText.current = value;
    emitted.current = value;
    editor.commands.setContent(loaded.current.doc, { emitUpdate: false });
  }, [editor, codec, value, port, emitted, loaded, loadedText]);

  return { port, onSource };
}
