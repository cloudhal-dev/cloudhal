/**
 * Where a live body's top-level blocks are (RFC-0058 §8, phase D6): the room's caret filter asks
 * which block a viewport names and which block a caret's position falls in. Built once per body
 * version by the room (`RoomBody.places`), in one pass over the top-level blocks.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import type { BlockPlaces } from "../live/presence-views.ts";

/** The places of `doc`'s top-level blocks: by `blockId`, and by document position. */
export function blockPlaces(doc: PMNode): BlockPlaces {
  const ids = new Map<string, number>();
  const starts: number[] = [];
  const names: (string | undefined)[] = [];
  doc.forEach((child, offset, index) => {
    const id = typeof child.attrs.blockId === "string" ? child.attrs.blockId : undefined;
    if (id !== undefined && !ids.has(id)) ids.set(id, index);
    starts.push(offset);
    names.push(id);
  });
  return {
    indexOf: (blockId) => ids.get(blockId),
    at: (pos) => {
      if (starts.length === 0 || !Number.isFinite(pos)) return undefined;
      // The last block that starts at or before `pos` (a position past the end is the last one).
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] as number) <= pos) lo = mid;
        else hi = mid - 1;
      }
      const id = names[lo];
      return id === undefined ? { index: lo } : { index: lo, id };
    },
  };
}
