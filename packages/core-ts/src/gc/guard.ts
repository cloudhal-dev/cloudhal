/**
 * The sweep's writer guard (RFC-0059 3a-C, #767; ADR-0060's 3a-C amendment). One statement in a
 * snapshot writer's own batch: it fails the batch when a body the snapshot adds is being deleted
 * by the sweep (`gc_objects` kind `body`, state `deleting`), or was within `GC_QUARANTINE_MS`.
 *
 * **Which rows (#876).** Those without `deleted_at` (a delete under way, or a run that died), and
 * those deleted less than the quarantine before the writer's operation **began**. An older row is
 * let through, though it stays until a pass drops it (`endQuarantine`, a day later): the writer
 * began after the object was gone, so it saw it missing and wrote it. That needs two honest
 * instants. The writer's is the start of its operation, before its first `head`; one that waits,
 * or a batch sent again, keeps it, which only makes the guard stricter. The sweep's `deleted_at`
 * is taken after the delete, never the run's start (`sweep-blobs.ts`).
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
import { GC_QUARANTINE_MS } from "./state.ts";

/**
 * The guard over `hashes`, the bodies the write adds; none when there is nothing to guard.
 * `startedAt`: when the writer's operation began, on its own (injected) clock.
 */
export function gcGuard(
  siteId: string,
  hashes: Iterable<string>,
  startedAt: Date,
  when?: SqlStatement,
): SqlStatement[] {
  const list = [...new Set(hashes)];
  if (list.length === 0) return [];
  const since = new Date(startedAt.getTime() - GC_QUARANTINE_MS).toISOString();
  return [
    {
      sql: `UPDATE gc_objects SET state = NULL
WHERE site_id = ? AND kind = 'body' AND state = 'deleting'
  AND (deleted_at IS NULL OR deleted_at >= ?) AND key IN (SELECT 'nodes/' || ? || '/' || value || '.json' FROM json_each(?))${when ? ` AND ${when.sql}` : ""}`,
      params: [siteId, since, siteId, JSON.stringify(list), ...(when?.params ?? [])],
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
