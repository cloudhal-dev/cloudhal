/**
 * "Changed since your last visit" in the article editor (RFC-0058 phase E5). The baseline and the
 * marker writes are `../useSeenBaseline.ts` (shared with the page editor, E6); this hook says what
 * shows until "Mark as seen": the banner's counts, since when and by whom (`ChangedSince.tsx`),
 * the changed fields' badges (`LiveField`) and the changed blocks' marks in the body editor
 * (`marks`). "Next change" walks through them in the form's order: a field scrolls to its
 * `[data-live-field]`, a block is revealed (`reveal`, E1).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { ChangedBlocks, RevealRequest } from "@cloudhal/ui/editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import { changeStops, type EntryChanges, entryChanges, noChanges } from "../../lib/seen-changes.ts";
import { diffMarker, type SeenMarker } from "../../lib/seen-marks.ts";
import { editorShape, fieldElement, scrollToField } from "../live/useFollow.ts";
import { type Shown, useSeenBaseline } from "../useSeenBaseline.ts";

export { SAVED_MS } from "../useSeenBaseline.ts";

export type ShownChanges = Shown<EntryChanges>;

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
export function formOrder(): string[] {
  if (typeof document === "undefined") return [];
  return [...document.querySelectorAll<HTMLElement>("[data-live-field]")].flatMap((el) =>
    el.dataset.liveField ? [el.dataset.liveField] : [],
  );
}

function goToField(name: string): void {
  const el = typeof document === "undefined" ? undefined : fieldElement(document, name);
  if (el) scrollToField(el);
}

async function articleChanges(
  marker: SeenMarker,
  node: ContentEntry,
  self: string | undefined,
): Promise<EntryChanges | undefined> {
  const changes = entryChanges(await diffMarker(marker, node, self), node);
  return noChanges(changes) ? undefined : changes;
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
  const { siteId, entryId } = o;
  const t = useT("presence");
  const base = useSeenBaseline({
    siteId,
    kind: "entry",
    nodeId: entryId,
    stored: o.stored,
    state: o.state,
    queryKey: ["entry", siteId, entryId],
    fetch: o.fetch ?? (() => api.entries.get(siteId, entryId)),
    changes: articleChanges,
  });
  const { shown } = base;
  const [reveal, setReveal] = useState<RevealRequest>();
  const step = useRef(0);
  const nonce = useRef(0);
  // A new baseline starts "Next change" from the top.
  useEffect(() => {
    if (shown) step.current = 0;
  }, [shown]);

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

  const { markSeen: seenAll } = base;
  const markSeen = useCallback(() => {
    setReveal(undefined);
    seenAll();
  }, [seenAll]);

  return { shown, fields, marks, reveal: shown ? reveal : undefined, next, markSeen };
}

/**
 * The body editor's one reveal request from several hosts (Follow's, "Next change"'s and the
 * address's `?block=`): the one asked last, under a nonce that grows with every new request from
 * any. A host that stops asking (its request gone) changes nothing: the last request stays, with
 * its nonce.
 */
export function useLatestReveal(
  ...requests: (RevealRequest | undefined)[]
): RevealRequest | undefined {
  const last = useRef<{ seen: (number | undefined)[]; n: number; pick?: RevealRequest }>({
    seen: [],
    n: 0,
  });
  const s = last.current;
  // Compared with what was seen, so a second render of the same inputs changes nothing.
  requests.forEach((request, i) => {
    if (request?.nonce === s.seen[i]) return;
    s.seen[i] = request?.nonce;
    if (request) {
      // Never below the request's own: a host alone passes its requests through unchanged.
      s.n = Math.max(s.n + 1, request.nonce);
      s.pick = { ...request, nonce: s.n };
    }
  });
  return s.pick;
}
