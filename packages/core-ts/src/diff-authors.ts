/**
 * Who made the changes a snapshot diff lists (RFC-0059, amendment A3, #945).
 *
 * `node_history` has one row per change of a snapshot, with its author. A diff may span many
 * snapshots, so a node may have several rows between its two ends. The rule:
 *
 * - **`author` is the last one** who changed the node between the two: whoever wrote the version
 *   `to` holds, or removed the node.
 * - **`others`** counts the other authors recorded for it in between, each once. It may be too low,
 *   never too high: a snapshot records one author per node, the last before it was taken.
 * - **`author: null` means not recorded.** Before changes had authors, a row named whoever took the
 *   snapshot, and so do the rows of an import and of a release. That is no author, so such a row
 *   counts only when it differs from the snapshot's actor. For a version that comes back (a release
 *   puts a pinned one live), an earlier recorded author of the same content is taken.
 * - **Forward only.** Without `from` among the snapshots before `to` (a comparison with a newer
 *   snapshot, or one on a side branch), nobody made these changes in this direction, and `authors`
 *   is left out. So it is when more than {@link MAX_STEPS} snapshots lie between.
 *
 * Cost: two rows read per snapshot in between, plus those snapshots' history rows. Worker-safe.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { UNKNOWN_WRITER } from "./store/snapshot-authors.ts";
import type { SnapshotDiff } from "./store/types.ts";
import type { SiteGraphStore } from "./store.ts";

export interface DiffAuthor {
  /** The node. */
  readonly id: string;
  /** Who changed it last; null when that was not recorded. */
  readonly author: Actor | null;
  /** How many other recorded authors changed it in between; left out when none did. */
  readonly others?: number;
}

export type AttributedDiff = SnapshotDiff & {
  /** One per listed node, in the diff's order: added, changed, removed. */
  readonly authors?: readonly DiffAuthor[];
};

/** Snapshots walked back from `to` before the authors are left out. */
export const MAX_STEPS = 2000;

/** `to` and the snapshots before it down to `from`; it stops early once they are older than it. */
const CHAIN = `WITH RECURSIVE chain(id, parent, at, step) AS (
  SELECT id, parent_id, created_at, 0 FROM snapshots WHERE id = ?
  UNION ALL
  SELECT s.id, s.parent_id, s.created_at, c.step + 1
  FROM chain AS c CROSS JOIN snapshots AS s ON s.id = c.parent
  WHERE c.id <> ? AND c.step < ?
    AND (c.parent = ? OR c.at >= (SELECT created_at FROM snapshots WHERE id = ?))
)
SELECT id FROM chain ORDER BY step`;

/** Whether the row `h` of the snapshot `s` names an author, and not just who took the snapshot. */
const recorded = (
  h: string,
  s: string,
) => `json_extract(${h}.actor, '$.id') <> '${UNKNOWN_WRITER.id}'
      AND (${s}.working IS NOT NULL OR ${s}.published = 0
        OR json_extract(${h}.actor, '$.id') <> json_extract(${s}.body, '$.actor.id'))`;

/** One row per node and author in the snapshots given, with the latest change of that author. */
const AUTHORS = `WITH changes AS (
  SELECT h.node_id, h.change, h.hash, j.key AS step,
    CASE WHEN ${recorded("h", "s")} THEN h.actor
      WHEN h.change <> 'removed' THEN (
        SELECT e.actor FROM node_history AS e CROSS JOIN snapshots AS b ON b.id = e.snapshot_id
        WHERE e.site_id = h.site_id AND e.node_id = h.node_id AND e.hash = h.hash
          AND e.change <> 'removed' AND e.created_at <= h.created_at AND ${recorded("e", "b")}
        ORDER BY e.created_at DESC, e.snapshot_id DESC LIMIT 1) END AS actor
  FROM json_each(?) AS j
  CROSS JOIN snapshots AS s ON s.id = j.value
  CROSS JOIN node_history AS h ON h.snapshot_id = s.id
)
SELECT node_id, change, hash, actor, min(step) AS step FROM changes
GROUP BY node_id, json_extract(actor, '$.kind'), json_extract(actor, '$.id')`;

type AuthorRow = {
  node_id: string;
  change: string;
  hash: string;
  actor: string | null;
  /** 0 for a change in `to` itself. */
  step: number;
};

async function diffAuthors(
  sql: SqlDriver,
  diff: SnapshotDiff,
  fromId: string,
  toId: string,
): Promise<DiffAuthor[] | undefined> {
  const chain = await sql.all<{ id: string }>(CHAIN, [toId, fromId, MAX_STEPS, fromId, fromId]);
  const between = chain.map((c) => c.id);
  if (between.pop() !== fromId) return undefined;
  const rows = await sql.all<AuthorRow>(AUTHORS, [JSON.stringify(between)]);
  const byNode = Map.groupBy(rows, (r) => r.node_id);
  /** `hash`: the version `to` holds, or null when it does not hold the node. */
  const of = (id: string, hash: string | null): DiffAuthor => {
    const all = (byNode.get(id) ?? []).sort((a, b) => a.step - b.step);
    const last = all[0];
    // The last row must be about this very change: rows may be missing for older snapshots.
    const fits = last && (hash === null ? last.change === "removed" : last.hash === hash);
    const author = fits && last.actor !== null ? last : undefined;
    const others = all.filter((r) => r.actor !== null && r !== author).length;
    return {
      id,
      author: author ? (JSON.parse(author.actor as string) as Actor) : null,
      ...(others > 0 ? { others } : {}),
    };
  };
  return [
    ...diff.added.map((n) => of(n.id, n.hash)),
    ...diff.changed.map(({ after }) => of(after.id, after.hash)),
    ...diff.removed.map((n) => of(n.id, null)),
  ];
}

/** `store.diffSnapshots`, with who made each change (see the module comment). */
export async function diffWithAuthors(
  store: SiteGraphStore,
  fromId: string,
  toId: string,
): Promise<AttributedDiff> {
  const diff = await store.diffSnapshots(fromId, toId);
  if (diff.added.length + diff.changed.length + diff.removed.length === 0)
    return { ...diff, authors: [] };
  const authors = await diffAuthors(store.sql, diff, fromId, toId);
  return authors ? { ...diff, authors } : diff;
}
