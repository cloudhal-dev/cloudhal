/**
 * "Changed since your last visit" in the page editor (RFC-0058 phase E6). The baseline and the
 * marker writes are E5's (`../useSeenBaseline.ts`): from the stored page, frozen on open, nothing
 * on a first visit, the marker rewritten on a newer stored copy, the room's *Saved*, "Mark as
 * seen", `pagehide` and unmount; on from the `presence` level, nothing at `off`. What shows until
 * "Mark as seen" (`lib/seen-page-changes.ts`):
 * - a "Changed" or "New" badge on each such section's card (`sectionMark`);
 * - the title's and the changed SEO fields' badges (`fields`, through `LiveField`);
 * - a changed rich-text section's changed blocks, marked in that section's editor alone
 *   (`marksFor(sectionId)`);
 * - the banner (`PageChangedSince.tsx`), whose "Next change" walks through them as the form shows
 *   them: a field scrolls to its `[data-live-field]`; a section scrolls to its card and moves focus
 *   to the card's heading, as Follow does (E3); a block is revealed in its section's editor alone
 *   (`revealFor(sectionId)`), by place only while that editor holds as many blocks as the stored
 *   index, else (Markdown mode, no editor) its section.
 */
import type { Page } from "@cloudhal/core-contracts";
import type { ChangedBlocks, RevealRequest } from "@cloudhal/ui/editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import type { SeenMarker } from "../../lib/seen-marks.ts";
import {
  noPageChanges,
  type PageChanges,
  type PageStop,
  pageChanges,
  pageStops,
} from "../../lib/seen-page-changes.ts";
import { formOrder } from "../article-editor/useArticleChanges.ts";
import { editorShape, scrollToField } from "../live/useFollow.ts";
import { type Shown, useSeenBaseline } from "../useSeenBaseline.ts";
import { focusSectionHeading, pageFieldElement } from "./usePageFollow.ts";

export type ShownPageChanges = Shown<PageChanges>;

export interface PageChangesState {
  /** What changed since the baseline, until "Mark as seen" (undefined: nothing to show). */
  shown: ShownPageChanges | undefined;
  /** The changed fields, for `LiveField`'s badges. */
  fields: ReadonlySet<string>;
  /** A section's badge: changed, new, or none. */
  sectionMark: (sectionId: string) => "changed" | "new" | undefined;
  /** A rich-text section's block marks. */
  marksFor: (sectionId: string) => ChangedBlocks | undefined;
  /** "Next change"'s reveal request for section `sectionId`'s editor (only the last one asked). */
  revealFor: (sectionId: string) => RevealRequest | undefined;
  next: () => void;
  markSeen: () => void;
}

const NO_FIELDS: ReadonlySet<string> = new Set();

async function changesOf(
  marker: SeenMarker,
  node: Page,
  self: string | undefined,
): Promise<PageChanges | undefined> {
  const changes = await pageChanges(marker, node, self);
  return noPageChanges(changes) ? undefined : changes;
}

/** Section `id`'s card. */
const cardOf = (id: string): HTMLElement | undefined => {
  const el = typeof document === "undefined" ? null : document.getElementById(`section-${id}`);
  return el instanceof HTMLElement ? el : undefined;
};

/** Scrolls section `id`'s card into view and moves focus to its heading. */
function goToSection(id: string): void {
  const card = cardOf(id);
  if (!card) return;
  scrollToField(card);
  focusSectionHeading(card);
}

function goToField(name: string): void {
  const el = typeof document === "undefined" ? undefined : pageFieldElement(document, name);
  if (el) scrollToField(el);
}

export function usePageChanges(o: {
  siteId: string;
  pageId: string;
  /** The page as stored (the editor's query). */
  stored: Page | undefined;
  /** The editor's live state: its *Saved* rewrites the marker. */
  state: SyncState;
  /** Reads the stored page on *Saved* (default: the pages API). */
  fetch?: () => Promise<Page>;
}): PageChangesState {
  const { siteId, pageId } = o;
  const t = useT("presence");
  const base = useSeenBaseline({
    siteId,
    kind: "page",
    nodeId: pageId,
    stored: o.stored,
    state: o.state,
    queryKey: ["page", siteId, pageId],
    fetch: o.fetch ?? (() => api.pages.get(siteId, pageId)),
    changes: changesOf,
  });
  const { shown } = base;
  const [reveal, setReveal] = useState<{ sectionId: string; request: RevealRequest }>();
  const step = useRef(0);
  const nonce = useRef(0);
  // A new baseline starts "Next change" from the top.
  useEffect(() => {
    if (shown) step.current = 0;
  }, [shown]);

  const fields = useMemo(() => (shown ? new Set(shown.fields) : NO_FIELDS), [shown]);
  const marked = useMemo(
    () => new Map(shown?.sections.map((s) => [s.id, s.added ? "new" : "changed"] as const)),
    [shown],
  );
  const sectionMark = useCallback((id: string) => marked.get(id), [marked]);
  const label = t("presence.seen.blockChanged");
  const marksFor = useCallback(
    (id: string): ChangedBlocks | undefined => {
      const m = shown?.blocks[id];
      return m ? { blocks: m.blocks, count: m.count, label } : undefined;
    },
    [shown, label],
  );

  const go = useCallback(
    (stop: PageStop) => {
      if ("field" in stop) return goToField(stop.field);
      const { sectionId, blockId, index } = stop;
      const card = cardOf(sectionId);
      const shape = card ? editorShape(card) : undefined;
      // No block, no editor, or Markdown mode: the section, then.
      if (blockId === undefined || !shape || shape.mode === "markdown")
        return goToSection(sectionId);
      const byPlace = index !== undefined && shape.blocks === shown?.blocks[sectionId]?.count;
      nonce.current += 1;
      setReveal({
        sectionId,
        request: { blockId, ...(byPlace ? { index } : {}), nonce: nonce.current },
      });
    },
    [shown],
  );

  const next = useCallback(() => {
    if (!shown) return;
    const stops = pageStops(shown, formOrder());
    const stop = stops[step.current % Math.max(1, stops.length)];
    step.current += 1;
    if (stop) go(stop);
  }, [shown, go]);

  const revealFor = useCallback(
    (id: string) => (shown && reveal?.sectionId === id ? reveal.request : undefined),
    [shown, reveal],
  );

  const { markSeen: seenAll } = base;
  const markSeen = useCallback(() => {
    setReveal(undefined);
    seenAll();
  }, [seenAll]);

  return { shown, fields, sectionMark, marksFor, revealFor, next, markSeen };
}
