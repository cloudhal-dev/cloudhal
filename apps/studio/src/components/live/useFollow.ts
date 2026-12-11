/**
 * Follow in the article editor (RFC-0058 §8, phase E2): pressing an agent's presence chip goes to
 * where it works, one scroll per press. `lib/live-follow.ts` picks the target; this hook watches
 * the body editor's shape (its mode and top-level blocks, through `bodyRef`), hands a block target
 * to the editor as a `reveal` request with a new `nonce`, scrolls a field target to its
 * `[data-live-field]`, and words where it went for the header's polite live region.
 *
 * On from the `presence` level (the decision on #538); at `off` there is no room, so nothing.
 */
import type { BodyBlock } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { liveAtLeast } from "../../lib/api/live.ts";
import {
  type EditorShape,
  type FollowInput,
  type FollowTarget,
  followTarget,
  noFollowReason,
} from "../../lib/live-follow.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { type FollowState, usePresenceWords } from "./usePresenceWords.ts";

/** What the header's stack and the activity panel need of Follow (articles and pages, E2/E3). */
export interface FollowChips {
  /** Follow is on: the site is at `presence` or above. */
  on: boolean;
  /** Where pressing the actor's chip goes, or `undefined` (its chip is then not a button). */
  target: (actorId: string) => object | undefined;
  /** The actor's chip words: `go`, or why it can't be followed. */
  state: (actorId: string) => FollowState;
  /** Goes where the actor works (nothing when it has no target). */
  go: (actorId: string) => void;
  /** Where the editor went, for a polite live region; `nonce` changes with every press. */
  announcement: { text: string; nonce: number } | undefined;
}

export interface Follow extends FollowChips {
  target: (actorId: string) => FollowTarget | undefined;
  /** The editor's request (the last block followed). */
  reveal: RevealRequest | undefined;
  /** Set on the body's container: the editor inside it is watched for its mode and blocks. */
  bodyRef: (el: HTMLElement | null) => void;
}

/** A field name as Studio's forms write `data-live-field` (dot-separated keys). */
const FIELD = /^[A-Za-z0-9_.-]{1,200}$/;

/** The element holding field `name`, if it is on screen. */
export function fieldElement(root: ParentNode, name: string): HTMLElement | undefined {
  if (!FIELD.test(name)) return undefined;
  const el = root.querySelector(`[data-live-field="${name}"]`);
  return el instanceof HTMLElement ? el : undefined;
}

/** Top-level children of ProseMirror's element that are not blocks (decorations, gap cursor). */
const NOT_A_BLOCK = ".ProseMirror-widget, .ProseMirror-gapcursor, .ProseMirror-trailingBreak";

/** The body editor's shape under `root`, or `undefined` while it has not loaded. */
export function editorShape(root: ParentNode): EditorShape | undefined {
  const editor = root.querySelector(".ch-md-editor");
  if (!editor) return undefined;
  const mode = editor.getAttribute("data-mode") === "markdown" ? "markdown" : "rich";
  const doc = editor.querySelector(".ProseMirror");
  let blocks = 0;
  for (const child of doc?.children ?? []) if (!child.matches(NOT_A_BLOCK)) blocks++;
  if (!doc && mode === "rich") return undefined;
  return { mode, blocks };
}

const sameShape = (a: EditorShape | undefined, b: EditorShape | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.mode === b.mode && a.blocks === b.blocks);

export const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scrolls a field into view (its first box when the wrapper draws none, `display: contents`). */
export function scrollToField(el: HTMLElement): void {
  const contents = getComputedStyle(el).display === "contents";
  const box = contents ? (el.firstElementChild ?? el) : el;
  box.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** Watches the editor under the element `bodyRef` is set on. */
function useEditorShape(): [EditorShape | undefined, (el: HTMLElement | null) => void] {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [shape, setShape] = useState<EditorShape>();
  useEffect(() => {
    if (!root || typeof MutationObserver !== "function") return;
    const read = () => {
      const next = editorShape(root);
      setShape((prev) => (sameShape(prev, next) ? prev : next));
    };
    read();
    // Top-level blocks come and go with childList; the mode switch is `data-mode`.
    const observer = new MutationObserver(read);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-mode"],
    });
    return () => {
      observer.disconnect();
      setShape(undefined);
    };
  }, [root]);
  return [shape, setRoot];
}

export function useFollow(o: {
  room: Pick<LiveRoomState, "presence" | "claims" | "level">;
  /** The entry's stored block index (`entry.body.blocks`). */
  blocks: readonly BodyBlock[] | undefined;
  /** The body edits through the room (`useArticleBody`'s `host`). */
  live: boolean;
}): Follow {
  const { t } = usePresenceWords();
  const [shape, bodyRef] = useEditorShape();
  const [reveal, setReveal] = useState<RevealRequest>();
  const [announcement, setAnnouncement] = useState<Follow["announcement"]>();
  const nonce = useRef(0);
  const on = liveAtLeast(o.room.level, "presence");
  const { presence, claims } = o.room;
  const input = useMemo(
    (): FollowInput => ({
      presence,
      claims,
      blocks: o.blocks,
      editor: shape,
      live: o.live,
      hasField: (name) =>
        typeof document !== "undefined" && fieldElement(document, name) !== undefined,
    }),
    [presence, claims, o.blocks, shape, o.live],
  );
  const target = useCallback(
    (actorId: string) => (on ? followTarget(actorId, input) : undefined),
    [on, input],
  );
  const state = useCallback(
    (actorId: string): FollowState =>
      followTarget(actorId, input) ? "go" : noFollowReason(actorId, input),
    [input],
  );
  const go = useCallback(
    (actorId: string) => {
      const to = target(actorId);
      if (!to) return;
      const name = presence.find((p) => p.actor.id === actorId)?.actor.name ?? actorId;
      nonce.current += 1;
      const n = nonce.current;
      if (to.blockId !== undefined || to.index !== undefined) {
        setReveal({
          ...(to.blockId !== undefined ? { blockId: to.blockId } : {}),
          ...(to.index !== undefined ? { index: to.index } : {}),
          nonce: n,
        });
        setAnnouncement({
          text: t("presence.follow.toBlock", { name }),
          nonce: n,
        });
        return;
      }
      const field = to.field ?? "";
      const el = typeof document === "undefined" ? undefined : fieldElement(document, field);
      if (el) scrollToField(el);
      setAnnouncement({
        text: t("presence.follow.toField", { name, field }),
        nonce: n,
      });
    },
    [target, presence, t],
  );
  return { on, target, state, go, reveal, announcement, bodyRef };
}
