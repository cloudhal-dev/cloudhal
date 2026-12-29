import type { Actor, NodeRef, Snapshot } from "@cloudhal/core-contracts";
import type { SnapshotDiff } from "./api.ts";

export type Change = "added" | "changed" | "removed";
export const CHANGES: Change[] = ["added", "changed", "removed"];

export interface DiffRow {
  change: Change;
  id: string;
  kind: NodeRef["kind"];
  /** Revision before (changed/removed) and after (added/changed). */
  from?: number;
  to?: number;
  /** Who changed it last; null: not recorded; absent: not known for this comparison. */
  author?: Actor | null;
  /** How many others changed it in between. */
  others?: number;
}

// Assets come before the pages and articles that show them (RFC-0004 §2.4).
const KIND_ORDER: Record<NodeRef["kind"], number> = {
  site: 0,
  menu: 1,
  taxonomy: 2,
  term: 3,
  asset: 4,
  page: 5,
  contentEntry: 6,
  redirect: 7,
  glossary: 8,
};

/** Flattens the API diff into rows grouped by change: site, menus, taxonomies, terms, media, pages, articles, redirects. */
export function diffRows(diff: SnapshotDiff): Record<Change, DiffRow[]> {
  const authors = new Map(diff.authors?.map(({ id, ...by }) => [id, by]));
  const sort = (rows: DiffRow[]) =>
    rows
      .map((row) => ({ ...row, ...authors.get(row.id) }))
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id));
  return {
    added: sort(diff.added.map((n) => ({ change: "added", id: n.id, kind: n.kind, to: n.rev }))),
    changed: sort(
      diff.changed.map(({ before, after }) => ({
        change: "changed",
        id: after.id,
        kind: after.kind,
        from: before.rev,
        to: after.rev,
      })),
    ),
    removed: sort(
      diff.removed.map((n) => ({ change: "removed", id: n.id, kind: n.kind, from: n.rev })),
    ),
  };
}

export type DiffBase = "previous" | "live";

/** What a snapshot can be compared against: its parent, and the live snapshot when that's another one. */
export function diffBases(
  snapshot: Pick<Snapshot, "id" | "parentId">,
  publishedSnapshotId: string | undefined,
): Partial<Record<DiffBase, string>> {
  const bases: Partial<Record<DiffBase, string>> = {};
  if (snapshot.parentId) bases.previous = snapshot.parentId;
  if (publishedSnapshotId && publishedSnapshotId !== snapshot.id) bases.live = publishedSnapshotId;
  return bases;
}

/** What a diff needs to know about a snapshot's ancestors. */
type Header = Pick<Snapshot, "id" | "parentId"> & { squashedInto?: string };

export interface KeptBases {
  bases: Partial<Record<DiffBase, string>>;
  /** Folded snapshots right before this one were passed over (or nothing else was left). */
  jumped: boolean;
  /** An ancestor is not among `known`, so a kept one may still be found. */
  unknown: boolean;
}

/**
 * `diffBases` among snapshots that still have their content (RFC-0059 §4.4): the previous one is
 * the nearest ancestor that was not folded, which is what the last snapshot of a folded session
 * needs, since its own parent folded into it. A folded snapshot has nothing to compare.
 */
export function keptBases(
  snapshot: Header,
  publishedSnapshotId: string | undefined,
  known: ReadonlyMap<string, Header>,
): KeptBases {
  if (snapshot.squashedInto) return { bases: {}, jumped: false, unknown: false };
  const { previous: parentId, ...rest } = diffBases(snapshot, publishedSnapshotId);
  let id = parentId;
  let jumped = false;
  for (let steps = 0; id !== undefined && steps <= known.size; steps++) {
    const parent = known.get(id);
    // Unknown and nothing folded so far: the server knows, and says so if it was folded.
    if (!parent) return { bases: jumped ? rest : { ...rest, previous: id }, jumped, unknown: true };
    if (!parent.squashedInto) return { bases: { ...rest, previous: id }, jumped, unknown: false };
    jumped = true;
    id = parent.parentId;
  }
  return { bases: rest, jumped, unknown: false };
}
