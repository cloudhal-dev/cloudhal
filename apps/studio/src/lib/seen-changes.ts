/**
 * What "changed since your last visit" shows in the article editor (RFC-0058 phase E5), from E4's
 * `diffMarker` (`./seen-marks.ts`): the body's changed blocks in their order, the other parts as
 * fields, the blocks removed, who changed the blocks, and the stops "Next change" walks through in
 * the order the form shows them. Pure; `components/article-editor/useArticleChanges.ts` uses it.
 */
import type { Actor, ContentEntry } from "@cloudhal/core-contracts";
import type { SeenDiff } from "./seen-marks.ts";

export interface EntryChanges {
  /** The body's changed and added blocks, in the body's order, with their place in it. */
  blocks: { blockId: string; index: number }[];
  /** Every other changed, added or removed part: `title`, `summary`, `fields.<key>`, `body`. */
  fields: string[];
  /** Body blocks removed since. */
  removed: number;
  /** Who changed the blocks, each once, in the body's order (never the person looking). */
  by: Actor[];
  /** How many top-level blocks the stored body has (the editor's marks hold by place only then). */
  count: number;
}

/** A stop of "Next change": a field (its `data-live-field`) or a body block. */
export type ChangeStop = { field: string } | { blockId: string; index: number };

export function entryChanges(diff: SeenDiff, entry: ContentEntry): EntryChanges {
  const blocks = entry.body.blocks ?? [];
  const touched = new Set([...diff.changed, ...diff.added]);
  const ids = new Set(blocks.map((b) => b.id));
  const out: EntryChanges = { blocks: [], fields: [], removed: 0, by: [], count: blocks.length };
  const named = new Set<string>();
  blocks.forEach((b, index) => {
    if (!touched.has(b.id)) return;
    out.blocks.push({ blockId: b.id, index });
    const actor = diff.by[b.id];
    if (actor && !named.has(actor.id)) {
      named.add(actor.id);
      out.by.push(actor);
    }
  });
  for (const part of touched) if (!ids.has(part)) out.fields.push(part);
  for (const part of diff.removed) {
    // Block ids are `blk_…` (RFC-0014); everything else is a field.
    if (part.startsWith("blk_")) out.removed++;
    else out.fields.push(part);
  }
  return out;
}

/** Nothing to show: the marker still describes the node. */
export const noChanges = (c: EntryChanges): boolean =>
  c.blocks.length === 0 && c.fields.length === 0 && c.removed === 0;

/**
 * "Next change"'s stops: the changed fields in `order` (the form's `data-live-field` names, top to
 * bottom), the blocks where `body` is (after it when the body itself changed), else at the end.
 * A changed field the form does not show is no stop.
 */
export function changeStops(changes: EntryChanges, order: readonly string[]): ChangeStop[] {
  const fields = new Set(changes.fields);
  const stops: ChangeStop[] = [];
  let body = false;
  for (const name of new Set(order)) {
    if (name === "body") {
      body = true;
      if (fields.has("body")) stops.push({ field: "body" });
      stops.push(...changes.blocks);
    } else if (fields.has(name)) stops.push({ field: name });
  }
  if (!body) stops.push(...changes.blocks);
  return stops;
}
