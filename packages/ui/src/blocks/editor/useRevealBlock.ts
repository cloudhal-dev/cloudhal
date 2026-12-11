/**
 * The editor's side of a reveal request (RFC-0058 phase E, Follow): with the host's `reveal`, the
 * rich editor gets `reveal-block.ts`'s plugin; each new `nonce` scrolls the named block to the
 * centre (no smooth scroll under reduced motion) and outlines it for `REVEAL_MS`. A request that
 * names no block does nothing.
 */
import type { Editor } from "@tiptap/core";
import { useEffect } from "react";
import { REVEAL_MS, revealKey, revealPlugin, revealTarget, setReveal } from "./reveal-block.ts";
import type { RevealRequest } from "./types.ts";

const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const ready = (editor: Editor | null): editor is Editor =>
  editor !== null && !editor.isDestroyed && revealKey.getState(editor.state) !== undefined;

export function useRevealBlock(editor: Editor | null, reveal: RevealRequest | undefined): void {
  const on = reveal !== undefined;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !on) return;
    editor.registerPlugin(revealPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(revealKey);
    };
  }, [editor, on]);

  const nonce = reveal?.nonce;
  const blockId = reveal?.blockId;
  const index = reveal?.index;
  useEffect(() => {
    if (nonce === undefined || !ready(editor)) return;
    const block = revealTarget(editor.state.doc, { blockId, index });
    if (!block) return;
    editor.view.dispatch(setReveal(editor.state.tr, { from: block.from, to: block.to }));
    const dom = editor.view.nodeDOM(block.from);
    if (dom instanceof HTMLElement) {
      dom.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    }
    const clear = () => {
      if (ready(editor)) editor.view.dispatch(setReveal(editor.state.tr, null));
    };
    const timer = setTimeout(clear, REVEAL_MS);
    return () => {
      clearTimeout(timer);
      clear();
    };
  }, [editor, nonce, blockId, index]);
}
