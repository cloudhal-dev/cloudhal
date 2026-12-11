/**
 * "Changed since your last visit" in the article editor (RFC-0058 phase E5, over E4's markers in
 * `../useSeenMarks.ts`). Per browser, by content hash, on from the `presence` level (the decisions
 * on #538); at `off`, or before Studio knows who is looking, it shows and writes nothing.
 *
 * - **The baseline** is taken once, when the stored article is first there and not refetching
 *   (the editor's `["entry", siteId, entryId]` query): the person's marker is diffed against that
 *   copy and the result is frozen for the session. No marker (a first visit) shows nothing, and
 *   one is written at once.
 * - **What shows** until "Mark as seen": the banner's counts, since when and by whom
 *   (`ChangedSince.tsx`), the changed fields' badges (`LiveField`) and the changed blocks' marks
 *   in the body editor (`marks`). "Next change" walks through them in the form's order: a field
 *   scrolls to its `[data-live-field]`, a block is revealed (`reveal`, E1).
 * - **The marker is rewritten** from the stored article the person has seen: whenever a newer
 *   stored copy arrives (a save, a refetch), on the room's *Saved* (one read of the stored
 *   article, at most every `SAVED_MS`), on "Mark as seen", on `pagehide` and on unmount. Never
 *   before the baseline is taken, so the marker it reads is the person's last visit.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { ChangedBlocks, RevealRequest } from "@cloudhal/ui/editor";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import { changeStops, type EntryChanges, entryChanges, noChanges } from "../../lib/seen-changes.ts";
import { buildMarker, diffMarker, type SeenMarker } from "../../lib/seen-marks.ts";
import { editorShape, fieldElement, scrollToField } from "../live/useFollow.ts";
import { useMe } from "../useMe.ts";
import { useSeenMarks } from "../useSeenMarks.ts";

/** The room's *Saved* reads the stored article at most this often. */
export const SAVED_MS = 10_000;

export interface ShownChanges extends EntryChanges {
  /** When the person's marker was last written (ms), if known. */
  since: number | undefined;
}

export interface ArticleChanges {
  /** What changed since the baseline, until "Mark as seen" (undefined: nothing to show). */
  shown: ShownChanges | undefined;
  /** The changed fields, for `LiveField`'s badges. */
  fields: ReadonlySet<string>;
  /** The body editor's marks. */
  marks: ChangedBlocks | undefined;
  /** "Next change"'s request for the body editor. */
  reveal: RevealRequest | undefined;
  next: () => void;
  markSeen: () => void;
}

const NO_FIELDS: ReadonlySet<string> = new Set();

/** The form's `data-live-field` names, top to bottom. */
function formOrder(): string[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>("[data-live-field]")].flatMap((el) =>
    el.dataset.liveField ? [el.dataset.liveField] : [],
  );
}

function goToField(name: string): void {
  const el = typeof document === "undefined" ? undefined : fieldElement(document, name);
  if (el) scrollToField(el);
}

export function useArticleChanges(o: {
  siteId: string;
  entryId: string;
  /** The article as stored (the editor's query). */
  stored: ContentEntry | undefined;
  /** The editor's live state: its *Saved* rewrites the marker. */
  state: SyncState;
  /** Reads the stored article on *Saved* (default: the entries API). */
  fetch?: () => Promise<ContentEntry>;
}): ArticleChanges {
  const { siteId, entryId, stored } = o;
  const t = useT("presence");
  const seen = useSeenMarks(siteId);
  const self = useMe().data?.actor.id;
  // Re-rendered when the editor's query settles; asked again in the effect, where it is current.
  const qc = useQueryClient();
  const fetching = useIsFetching({ queryKey: ["entry", siteId, entryId] }) > 0;
  const [view, setView] = useState<{ id: string; changes: ShownChanges }>();
  const [reveal, setReveal] = useState<RevealRequest>();
  const at = useRef({ seen, stored, fetch: o.fetch });
  at.current = { seen, stored, fetch: o.fetch };
  /** The entry whose baseline is taken, the newest `rev` kept, and its marker once built. */
  const taken = useRef<string | undefined>(undefined);
  const lastRev = useRef(-1);
  const built = useRef<{ id: string; rev: number; marker: SeenMarker } | undefined>(undefined);
  const step = useRef(0);
  const nonce = useRef(0);

  /** Builds `node`'s marker (kept for `flush`) and, with `write`, keeps it. */
  const keep = useCallback(async (node: ContentEntry, write: boolean) => {
    const marker = await buildMarker(node);
    const newer = !built.current || built.current.id !== node.id || built.current.rev <= node.rev;
    if (!newer || taken.current !== node.id) return;
    built.current = { id: node.id, rev: node.rev, marker };
    if (write) at.current.seen.write("entry", node.id, marker);
  }, []);

  // The baseline: once per article, when it is stored, settled and the person known.
  useEffect(() => {
    if (!seen.on || !stored || stored.id !== entryId || fetching) return;
    if (taken.current === entryId || qc.isFetching({ queryKey: ["entry", siteId, entryId] }) > 0)
      return;
    taken.current = entryId;
    lastRev.current = stored.rev;
    step.current = 0;
    const marker = seen.read("entry", entryId);
    const since = seen.seenAt("entry", entryId);
    void keep(stored, marker === undefined);
    if (!marker) return;
    void diffMarker(marker, stored, self).then((diff) => {
      const changes = entryChanges(diff, stored);
      if (taken.current === entryId && !noChanges(changes))
        setView({ id: entryId, changes: { ...changes, since } });
    });
  }, [seen, stored, siteId, entryId, fetching, self, keep, qc]);

  // A newer stored copy is what the person sees now (their save, a refetch).
  useEffect(() => {
    if (taken.current !== entryId || !stored || stored.id !== entryId) return;
    if (stored.rev === lastRev.current) return;
    lastRev.current = stored.rev;
    void keep(stored, true);
  }, [stored, entryId, keep]);

  // The room's *Saved*: the stored article holds what the person saw go in.
  const lastRead = useRef(0);
  useEffect(() => {
    if (o.state !== "saved" || taken.current !== entryId) return;
    const read = () => {
      lastRead.current = Date.now();
      const get = at.current.fetch ?? (() => api.entries.get(siteId, entryId));
      get().then(
        (node) => node.id === entryId && void keep(node, true),
        () => undefined,
      );
    };
    const wait = lastRead.current + SAVED_MS - Date.now();
    if (wait <= 0) return read();
    const timer = setTimeout(read, wait);
    return () => clearTimeout(timer);
  }, [o.state, siteId, entryId, keep]);

  // Leaving: the last marker built, written at once (no hashing left to wait for).
  useEffect(() => {
    const flush = () => {
      const b = built.current;
      if (b && b.id === entryId && taken.current === entryId)
        at.current.seen.write("entry", entryId, b.marker);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [entryId]);

  const shown = seen.on && view?.id === entryId ? view.changes : undefined;
  const fields = useMemo(() => (shown ? new Set(shown.fields) : NO_FIELDS), [shown]);
  const label = t("presence.seen.blockChanged");
  const marks = useMemo(
    (): ChangedBlocks | undefined =>
      shown && shown.blocks.length > 0
        ? { blocks: shown.blocks, count: shown.count, label }
        : undefined,
    [shown, label],
  );

  const next = useCallback(() => {
    if (!shown) return;
    const stops = changeStops(shown, formOrder());
    const stop = stops[step.current % Math.max(1, stops.length)];
    step.current += 1;
    if (!stop) return;
    if ("field" in stop) return goToField(stop.field);
    const shape = typeof document === "undefined" ? undefined : editorShape(document);
    // Markdown mode cannot show a block: the body, then.
    if (shape?.mode === "markdown") return goToField("body");
    // A place holds only while the editor has as many blocks as the stored index.
    const byPlace = shape?.blocks === shown.count;
    nonce.current += 1;
    setReveal({
      blockId: stop.blockId,
      ...(byPlace ? { index: stop.index } : {}),
      nonce: nonce.current,
    });
  }, [shown]);

  const markSeen = useCallback(() => {
    setView(undefined);
    setReveal(undefined);
    const node = at.current.stored;
    if (node && node.id === entryId && taken.current === entryId) void keep(node, true);
  }, [entryId, keep]);

  return { shown, fields, marks, reveal: shown ? reveal : undefined, next, markSeen };
}

/**
 * The body editor's one reveal request from two hosts (Follow's and "Next change"'s): the one
 * asked last, under a nonce that grows with every new request from either. A host that stops
 * asking (its request gone) changes nothing: the last request stays, with its nonce.
 */
export function useLatestReveal(
  a: RevealRequest | undefined,
  b: RevealRequest | undefined,
): RevealRequest | undefined {
  const last = useRef<{ a?: number; b?: number; n: number; pick?: RevealRequest }>({ n: 0 });
  const s = last.current;
  // Compared with what was seen, so a second render of the same inputs changes nothing.
  for (const [key, request] of [
    ["a", a],
    ["b", b],
  ] as const) {
    if (request?.nonce === s[key]) continue;
    s[key] = request?.nonce;
    if (request) {
      // Never below the request's own: a host alone passes its requests through unchanged.
      s.n = Math.max(s.n + 1, request.nonce);
      s.pick = { ...request, nonce: s.n };
    }
  }
  return s.pick;
}
