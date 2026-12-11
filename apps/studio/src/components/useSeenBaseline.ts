/**
 * "Changed since your last visit" in an editor (RFC-0058 phases E5 and E6): the baseline and the
 * marker writes, over E4's markers (`./useSeenMarks.ts`). Per browser, by content hash, on from
 * the `presence` level (the decisions on #538); at `off`, or before Studio knows who is looking,
 * it shows and writes nothing. `article-editor/useArticleChanges.ts` and
 * `page-editor/usePageChanges.ts` say what the changes are and how to go to them.
 *
 * - **The baseline** is taken once, when the stored node is first there and not refetching (the
 *   editor's query, `queryKey`): the person's marker is handed to `changes` with that copy and the
 *   result is frozen for the session. No marker (a first visit) shows nothing, and one is written
 *   at once.
 * - **The marker is rewritten** from the stored node the person has seen: whenever a newer stored
 *   copy arrives (a save, a refetch), on the room's *Saved* (one read of the stored node, at most
 *   every `SAVED_MS`), on "Mark as seen", on `pagehide` and on unmount. Never before the baseline
 *   is taken, so the marker it reads is the person's last visit. The baseline is taken once per
 *   node (`taken`, a ref React's double mount keeps), so a second mount neither diffs again nor
 *   writes before the first marker is built.
 */
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SyncState } from "../lib/live-fields.ts";
import { buildMarker, type SeenKind, type SeenMarker, type SeenNode } from "../lib/seen-marks.ts";
import { useMe } from "./useMe.ts";
import { useSeenMarks } from "./useSeenMarks.ts";

/** The room's *Saved* reads the stored node at most this often. */
export const SAVED_MS = 10_000;

/** What an editor shows, with when the person's marker was last written (ms), if known. */
export type Shown<C> = C & { since: number | undefined };

export interface SeenBaseline<C> {
  /** What changed since the baseline, until "Mark as seen" (undefined: nothing to show). */
  shown: Shown<C> | undefined;
  /** Clears what shows and rewrites the marker from the stored node. */
  markSeen: () => void;
}

export function useSeenBaseline<N extends SeenNode, C extends object>(o: {
  siteId: string;
  kind: SeenKind;
  nodeId: string;
  /** The node as stored (the editor's query). */
  stored: N | undefined;
  /** The editor's live state: its *Saved* rewrites the marker. */
  state: SyncState;
  /** The editor's query, whose refetches the baseline waits out. */
  queryKey: readonly unknown[];
  /** Reads the stored node on *Saved*. */
  fetch: () => Promise<N>;
  /** What to show from the person's marker and the stored node (undefined: nothing). */
  changes: (marker: SeenMarker, node: N, self: string | undefined) => Promise<C | undefined>;
}): SeenBaseline<C> {
  const { siteId, kind, nodeId, stored, queryKey } = o;
  const seen = useSeenMarks(siteId);
  const self = useMe().data?.actor.id;
  // Re-rendered when the editor's query settles; asked again in the effect, where it is current.
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey }) > 0;
  const [view, setView] = useState<{ id: string; changes: Shown<C> }>();
  const at = useRef({ seen, stored, fetch: o.fetch, changes: o.changes, queryKey });
  at.current = { seen, stored, fetch: o.fetch, changes: o.changes, queryKey };
  /** The node whose baseline is taken, the newest `rev` kept, and its marker once built. */
  const taken = useRef<string | undefined>(undefined);
  const lastRev = useRef(-1);
  const built = useRef<{ id: string; rev: number; marker: SeenMarker } | undefined>(undefined);

  /** Builds `node`'s marker (kept for `flush`) and, with `write`, keeps it. */
  const keep = useCallback(
    async (node: N, write: boolean) => {
      const marker = await buildMarker(node);
      const newer = !built.current || built.current.id !== node.id || built.current.rev <= node.rev;
      if (!newer || taken.current !== node.id) return;
      built.current = { id: node.id, rev: node.rev, marker };
      if (write) at.current.seen.write(kind, node.id, marker);
    },
    [kind],
  );

  // The baseline: once per node, when it is stored, settled and the person known.
  useEffect(() => {
    if (!seen.on || !stored || stored.id !== nodeId || fetching) return;
    if (taken.current === nodeId || qc.isFetching({ queryKey: at.current.queryKey }) > 0) return;
    taken.current = nodeId;
    lastRev.current = stored.rev;
    const marker = seen.read(kind, nodeId);
    const since = seen.seenAt(kind, nodeId);
    void keep(stored, marker === undefined);
    if (!marker) return;
    void at.current.changes(marker, stored, self).then((changes) => {
      if (taken.current === nodeId && changes)
        setView({ id: nodeId, changes: { ...changes, since } });
    });
  }, [seen, stored, kind, nodeId, fetching, self, keep, qc]);

  // A newer stored copy is what the person sees now (their save, a refetch).
  useEffect(() => {
    if (taken.current !== nodeId || !stored || stored.id !== nodeId) return;
    if (stored.rev === lastRev.current) return;
    lastRev.current = stored.rev;
    void keep(stored, true);
  }, [stored, nodeId, keep]);

  // The room's *Saved*: the stored node holds what the person saw go in.
  const lastRead = useRef(0);
  useEffect(() => {
    if (o.state !== "saved" || taken.current !== nodeId) return;
    const read = () => {
      lastRead.current = Date.now();
      at.current.fetch().then(
        (node) => node.id === nodeId && void keep(node, true),
        () => undefined,
      );
    };
    const wait = lastRead.current + SAVED_MS - Date.now();
    if (wait <= 0) return read();
    const timer = setTimeout(read, wait);
    return () => clearTimeout(timer);
  }, [o.state, nodeId, keep]);

  // Leaving: the last marker built, written at once (no hashing left to wait for).
  useEffect(() => {
    const flush = () => {
      const b = built.current;
      if (b && b.id === nodeId && taken.current === nodeId)
        at.current.seen.write(kind, nodeId, b.marker);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [kind, nodeId]);

  const markSeen = useCallback(() => {
    setView(undefined);
    const node = at.current.stored;
    if (node && node.id === nodeId && taken.current === nodeId) void keep(node, true);
  }, [nodeId, keep]);

  const shown = seen.on && view?.id === nodeId ? view.changes : undefined;
  return { shown, markSeen };
}
