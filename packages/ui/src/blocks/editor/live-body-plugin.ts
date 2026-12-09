/**
 * The live body's ProseMirror plugin (RFC-0058 §4, §8, phase D5): it keeps the editor's document
 * and the commit client's (`CommitClient`, `@cloudhal/core-ts/body-doc`) the same document.
 *
 * - **Local edits** (any transaction that is not the room's) go into the client as they apply, and
 *   wait there until they are sent. A transaction whose document is not the one the client last
 *   saw (something replaced the state behind the plugin) marks the plugin `broken`: the port then
 *   starts over from the room.
 * - **The room's steps** arrive as transactions the port builds from the client's recorded rebases
 *   (`remote`): never in the undo history, with `rebased` set so `prosemirror-history` maps the
 *   person's own undo steps through them (`historyPreserveItems`, as prosemirror-collab does).
 * - **Fix-ups run on local edits only** (§4, from EmDash): a transaction a plugin appends to one of
 *   the room's (`appendTransaction`: a trailing paragraph, an autolink) is filtered out, so no fix is
 *   made once per client. ProseMirror filters an appended transaction before it marks it as one, so
 *   the port raises `guard.remote` while it dispatches the room's steps, and every other transaction
 *   made meanwhile is refused. Appended to a local edit it is a local edit, and is sent.
 * - **A refused suffix** is marked on its block for a few seconds (`refused`, a node decoration).
 * - **Large edits** (a big paste) whose single step would not fit a `steps` frame are made again as
 *   several block-level steps that each fit (`splitOversized`); a block too large for a frame on its
 *   own is refused here, since the room could never take it.
 */
import type { CommitClient } from "@cloudhal/core-ts/body-doc";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, Selection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { splitOversized } from "./live-body-split.ts";

export interface LiveBodyValue {
  client: CommitClient;
  /** The document the client holds (the editor's, as of the last transaction). */
  synced: PMNode;
  /** Blocks whose last change the room refused, marked for a moment. */
  refused: DecorationSet;
  /** The editor's document left the client's: the port must start over. */
  broken: boolean;
  /** Counts local edits (the plugin view sends after one). */
  local: number;
}

export type LiveBodyMeta =
  | { kind: "remote"; mark?: { from: number; to: number } }
  | { kind: "reset"; client: CommitClient }
  | { kind: "clear" }
  | { kind: "source" };

export const liveBodyKey = new PluginKey<LiveBodyValue>("cloudhalLiveBody");

/** The class a refused block shows (styled in `styles.css`). */
export const REFUSED_CLASS = "ch-live-refused";

export interface LiveBodyPluginOptions {
  client: CommitClient;
  /** Set while the port dispatches the room's steps (see the module comment). */
  guard: { remote: boolean };
  /** A local edit went into the client (send it). */
  onLocal: () => void;
  /** A local edit too large to send (one block over a frame). */
  onTooLarge: () => void;
  /** The editor's document left the client's (see `broken`). */
  onBroken: () => void;
  /** The `title` a refused block shows. */
  refusedLabel?: string;
}

const metaOf = (tr: Transaction): LiveBodyMeta | undefined =>
  tr.getMeta(liveBodyKey) as LiveBodyMeta | undefined;

/** Markdown mode's change on a live body (the source already shows it: not emitted again). */
export const fromSource = (tr: Transaction): boolean => metaOf(tr)?.kind === "source";

/** True for the room's own transactions (and the port's resets). */
function isRemote(tr: Transaction): boolean {
  const kind = metaOf(tr)?.kind;
  return kind === "remote" || kind === "reset";
}

/** The refused marks after a local edit: a block the person changed again loses its mark. */
function clearTouched(set: DecorationSet, tr: Transaction): DecorationSet {
  if (set === DecorationSet.empty) return set;
  let out = set;
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldFrom, _oldTo, from, to) => {
      const hit = out.find(rest.map(from, -1), rest.map(to, 1));
      if (hit.length) out = out.remove(hit);
    });
  });
  return out;
}

function applyState(
  tr: Transaction,
  value: LiveBodyValue,
  next: EditorState,
  label: string | undefined,
): LiveBodyValue {
  const meta = metaOf(tr);
  if (meta?.kind === "reset")
    return {
      client: meta.client,
      synced: next.doc,
      refused: DecorationSet.empty,
      broken: false,
      local: value.local,
    };
  let refused =
    meta?.kind === "clear" ? DecorationSet.empty : value.refused.map(tr.mapping, tr.doc);
  if (meta?.kind === "remote") {
    if (meta.mark)
      refused = refused.add(tr.doc, [
        Decoration.node(meta.mark.from, meta.mark.to, {
          class: REFUSED_CLASS,
          ...(label ? { title: label } : {}),
        }),
      ]);
    return { ...value, synced: next.doc, refused };
  }
  if (!tr.docChanged) return refused === value.refused ? value : { ...value, refused };
  if (value.broken || tr.before !== value.synced)
    return { ...value, broken: true, synced: next.doc, refused };
  try {
    value.client.apply(tr.steps);
  } catch {
    return { ...value, broken: true, synced: next.doc, refused };
  }
  return {
    ...value,
    synced: next.doc,
    refused: clearTouched(refused, tr),
    local: value.local + 1,
  };
}

export function liveBodyPlugin(options: LiveBodyPluginOptions): Plugin<LiveBodyValue> {
  let view: EditorView | undefined;
  return new Plugin<LiveBodyValue>({
    key: liveBodyKey,
    // Undo maps the person's own steps through others' (prosemirror-collab's flag): one history
    // item per step, never merged, so the items line up with the client's unconfirmed steps.
    historyPreserveItems: true,
    state: {
      init: (_, state) => ({
        client: options.client,
        synced: state.doc,
        refused: DecorationSet.empty,
        broken: false,
        local: 0,
      }),
      apply: (tr, value, _old, next) => applyState(tr, value, next, options.refusedLabel),
    },
    filterTransaction: (tr, state) => {
      if (isRemote(tr)) return true;
      if (options.guard.remote) return false;
      if (!tr.docChanged) return true;
      const split = splitOversized(tr);
      if (split === undefined) return true;
      if (split === "too_large") {
        options.onTooLarge();
        return false;
      }
      // The same change as steps that each fit a frame, once this transaction is out of the way.
      queueMicrotask(() => {
        if (!view || view.state.doc !== state.doc) return;
        const again = view.state.tr;
        for (const step of split) again.step(step);
        try {
          again.setSelection(Selection.fromJSON(again.doc, tr.selection.toJSON()));
        } catch {
          // The selection does not fit the result: ProseMirror's mapped one stays.
        }
        view.dispatch(again.scrollIntoView());
      });
      return false;
    },
    props: {
      decorations: (state) => liveBodyKey.getState(state)?.refused,
    },
    view: (editorView) => {
      view = editorView;
      return {
        update: (v, prev) => {
          const now = liveBodyKey.getState(v.state);
          const was = liveBodyKey.getState(prev);
          if (now?.broken && !was?.broken) options.onBroken();
          else if (now && now.local !== was?.local) options.onLocal();
        },
        destroy: () => {
          view = undefined;
        },
      };
    },
  });
}
