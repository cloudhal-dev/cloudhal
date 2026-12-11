/**
 * What "changed since your last visit" shows in the page editor (RFC-0058 phase E6), from E4's
 * `diffMarker` and the marker's `page` details (`./seen-page.ts`): the sections changed and new in
 * the page's order, the title and SEO fields changed, the sections removed (named when the marker
 * says how), each changed rich-text section's changed blocks, who changed them, and the stops
 * "Next change" walks through. Pure; `components/page-editor/usePageChanges.ts` uses it.
 *
 * An older marker (no `page` details) still gives the sections and the title; SEO changed is then
 * the field `seo` (no badge, a stop at the SEO card), removed sections are counted, not named, and
 * no block is marked.
 */
import type { Actor, Page } from "@cloudhal/core-contracts";
import { buildMarker, diffMarker, type SeenMarker, type SeenSectionName } from "./seen-marks.ts";

export interface SectionBlocks {
  /** The changed and added blocks, in the section's order, with their place in it. */
  blocks: { blockId: string; index: number }[];
  /** How many top-level blocks the section's stored index has. */
  count: number;
}

export interface PageChanges {
  /** Sections changed (`added: false`) or new (`added: true`), in the page's order. */
  sections: { id: string; added: boolean }[];
  /** The changed live fields: `title`, `seo.<key>` (or `seo` when the keys are not known). */
  fields: string[];
  /** Sections removed since, with what names them when the marker kept it. */
  removed: { id: string; name?: SeenSectionName }[];
  /** A changed rich-text section's changed blocks, by section id. */
  blocks: Record<string, SectionBlocks>;
  /** Who changed those blocks, each once, in the page's order (never the person looking). */
  by: Actor[];
}

/** A stop of "Next change": a field, a section card, or a block in a section's editor. */
export type PageStop = { field: string } | { sectionId: string; blockId?: string; index?: number };

const PAGE_PART = "p:";

function seoFields(before: SeenMarker, now: SeenMarker): string[] {
  const old = before.page?.seo;
  const cur = now.page?.seo ?? {};
  if (!old) return ["seo"];
  const keys = [...new Set([...Object.keys(old), ...Object.keys(cur)])].sort();
  return keys.filter((k) => old[k] !== cur[k]).map((k) => `seo.${k}`);
}

/** The changes in `page` since `before`; `self` is the person looking. */
export async function pageChanges(
  before: SeenMarker,
  page: Page,
  self?: string,
): Promise<PageChanges> {
  const [diff, now] = await Promise.all([diffMarker(before, page, self), buildMarker(page)]);
  const changed = new Set(diff.changed);
  const added = new Set(diff.added);
  const out: PageChanges = { sections: [], fields: [], removed: [], blocks: {}, by: [] };
  if (changed.has("p:title")) out.fields.push("title");
  if (changed.has("p:seo")) out.fields.push(...seoFields(before, now));
  const named = new Set<string>();
  for (const s of page.sections) {
    if (added.has(s.id)) out.sections.push({ id: s.id, added: true });
    if (!changed.has(s.id)) continue;
    out.sections.push({ id: s.id, added: false });
    const old = before.page?.blocks[s.id];
    if (s.kind !== "richText" || !s.blocks || !old) continue;
    const marked: SectionBlocks = { blocks: [], count: s.blocks.length };
    s.blocks.forEach((b, index) => {
      if (old[b.id] === b.hash.slice(0, 12)) return;
      marked.blocks.push({ blockId: b.id, index });
      if (b.by && b.by.id !== self && !named.has(b.by.id)) {
        named.add(b.by.id);
        out.by.push(b.by);
      }
    });
    if (marked.blocks.length > 0) out.blocks[s.id] = marked;
  }
  for (const part of diff.removed) {
    if (part.startsWith(PAGE_PART)) continue;
    const name = before.page?.names[part];
    out.removed.push(name ? { id: part, name } : { id: part });
  }
  return out;
}

/** Nothing to show: the marker still describes the page. */
export const noPageChanges = (c: PageChanges): boolean =>
  c.sections.length === 0 && c.fields.length === 0 && c.removed.length === 0;

/**
 * "Next change"'s stops: the changed fields in `order` (the form's `data-live-field` names, top
 * to bottom; `seo` where the first `seo.` field is), then the sections in the page's order: a
 * section with marked blocks stops at each of them, any other at its card.
 */
export function pageStops(changes: PageChanges, order: readonly string[]): PageStop[] {
  const fields = new Set(changes.fields);
  const stops: PageStop[] = [];
  for (const name of new Set(order)) {
    if (fields.has(name)) stops.push({ field: name });
    else if (name.startsWith("seo.") && fields.has("seo")) {
      fields.delete("seo");
      stops.push({ field: "seo" });
    }
  }
  for (const { id } of changes.sections) {
    const marked = changes.blocks[id];
    if (!marked) stops.push({ sectionId: id });
    else for (const b of marked.blocks) stops.push({ sectionId: id, ...b });
  }
  return stops;
}
