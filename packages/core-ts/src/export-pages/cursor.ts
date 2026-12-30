/**
 * `after`: the sort key of a row, as a JSON list of its columns. A plain key (RFC-0063): it names
 * a position and carries no right, since every query has the site in its `WHERE`, so one from
 * another site is only a place in this one. Worker-safe.
 */
import type { NodeRow, SnapshotRow } from "../sync-bundle.ts";
import { PageQueryError } from "./types.ts";

/** Longer than any key the pages give: a kind, a timestamp and an id. */
const MAX_CURSOR = 1_000;

export const cursorOf = (...key: readonly string[]): string => JSON.stringify(key);

/** A node's place: the columns of the index `nodes_site_kind_created`, so a page is a seek. */
export const nodeCursor = (n: Pick<NodeRow, "kind" | "created_at" | "id">): string =>
  cursorOf(n.kind, n.created_at, n.id);

export const snapshotCursor = (s: Pick<SnapshotRow, "created_at" | "id">): string =>
  cursorOf(s.created_at, s.id);

/** The `size` columns of a cursor; undefined without one. */
export function parseCursor(after: string | undefined, size: number): string[] | undefined {
  if (after === undefined) return undefined;
  if (after.length <= MAX_CURSOR)
    try {
      const key: unknown = JSON.parse(after);
      if (Array.isArray(key) && key.length === size && key.every((k) => typeof k === "string"))
        return key;
    } catch {
      // Answered below, without the parser's words.
    }
  throw new PageQueryError("after must be the `next` of a page before it");
}
