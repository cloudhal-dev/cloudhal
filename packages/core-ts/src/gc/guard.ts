/**
 * The sweep's writer guard (RFC-0059 3a-C, #767; ADR-0060's 3a-C amendment). One statement in a
 * snapshot writer's own batch: it fails the batch when a body the snapshot adds is being deleted
 * by the sweep (`gc_objects` kind `body`, state `deleting`, quarantine included).
 *
 * Normally it touches no row. When one matches, `SET state = NULL` violates the column's NOT NULL,
 * which aborts the whole atomic batch on every driver (D1, better-sqlite3, do-sqlite; pinned by the
 * storage conformance suite). `isGcGuardError` recognises that failure by the column it names, and
 * callers map it to `GcInProgressError` (409 `conflict`, `gc_in_progress`). AGENTS.md rule 4:
 * no transaction, only the batch's own atomicity.
 *
 * In snapshot create and release apply it is never a batch's first statement, so `casBatch`'s aim
 * is unchanged; release apply passes its site guard (`when`), so the guard fires only when the
 * pointer flip applied. A sync import puts it first, with the import hold (`import-hold.ts`).
 * Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";

/** The guard over `hashes`, the bodies the write adds; none when there is nothing to guard. */
export function gcGuard(
  siteId: string,
  hashes: Iterable<string>,
  when?: SqlStatement,
): SqlStatement[] {
  const list = [...new Set(hashes)];
  if (list.length === 0) return [];
  return [
    {
      sql: `UPDATE gc_objects SET state = NULL
WHERE site_id = ? AND kind = 'body' AND state = 'deleting'
  AND key IN (SELECT 'nodes/' || ? || '/' || value || '.json' FROM json_each(?))${when ? ` AND ${when.sql}` : ""}`,
      params: [siteId, siteId, JSON.stringify(list), ...(when?.params ?? [])],
    },
  ];
}

/** The hashes of `nodes` that `base` does not hold: the bodies a write adds over its base. */
export function freshHashes(
  nodes: readonly Pick<NodeRef, "hash">[],
  base: { readonly nodes: readonly Pick<NodeRef, "hash">[] } | undefined,
): string[] {
  const held = new Set((base?.nodes ?? []).map((n) => n.hash));
  return nodes.map((n) => n.hash).filter((h) => !held.has(h));
}
