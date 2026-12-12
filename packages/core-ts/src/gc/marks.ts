/**
 * The statements on `gc_objects` every blob step shares (RFC-0059 3a-C, #767): marks inserted,
 * dropped when the re-check finds them live, moved to `deleting`, then settled (rows dropped, or,
 * for bodies, kept `deleting` with `deleted_at` for the quarantine). Every statement carries the
 * lease. Keys travel as one `json_each(?)` parameter (#676 decision 8). Worker-safe.
 */
import type { BlobListObject, BlobStore, SqlStatement } from "@cloudhal/storage";
import { leased } from "./state.ts";

export type GcObjectKind = "bucket" | "pack" | "index" | "bundle" | "body";

export interface MarkScope {
  readonly siteId: string;
  readonly token: string;
  readonly kind: GcObjectKind;
  readonly now: number;
}

const iso = (ms: number) => new Date(ms).toISOString();

function lease(s: MarkScope): SqlStatement {
  return leased(s.siteId, s.token);
}

/** Marks `objects` (`marked`); a key already marked or `deleting` is left as it is. */
export function insertMarks(s: MarkScope, objects: readonly BlobListObject[]): SqlStatement {
  const g = lease(s);
  return {
    sql: `INSERT OR IGNORE INTO gc_objects (site_id, kind, key, state, bytes, uploaded, marked_at)
SELECT ?, ?, json_extract(value, '$[0]'), 'marked', json_extract(value, '$[1]'), json_extract(value, '$[2]'), ?
FROM json_each(?) WHERE ${g.sql}`,
    params: [
      s.siteId,
      s.kind,
      iso(s.now),
      JSON.stringify(objects.map((o) => [o.key, o.size, o.uploaded?.toISOString() ?? null])),
      ...(g.params ?? []),
    ],
  };
}

/** Drops the marks of `keys` still `marked` (and, with `when`, only where it holds). */
export function dropMarks(
  s: MarkScope,
  keys: readonly string[],
  when?: SqlStatement,
): SqlStatement {
  const g = lease(s);
  return {
    sql: `DELETE FROM gc_objects WHERE site_id = ? AND kind = ? AND state = 'marked'
  AND key IN (SELECT value FROM json_each(?)) AND ${g.sql}${when ? ` AND ${when.sql}` : ""}`,
    params: [s.siteId, s.kind, JSON.stringify(keys), ...(g.params ?? []), ...(when?.params ?? [])],
  };
}

/** Moves the marks of `keys` to `deleting` (with `when`, only where it still holds: the re-check). */
export function setDeleting(
  s: MarkScope,
  keys: readonly string[],
  when?: SqlStatement,
): SqlStatement {
  const g = lease(s);
  return {
    sql: `UPDATE gc_objects SET state = 'deleting' WHERE site_id = ? AND kind = ? AND state = 'marked'
  AND key IN (SELECT value FROM json_each(?)) AND ${g.sql}${when ? ` AND ${when.sql}` : ""}`,
    params: [s.siteId, s.kind, JSON.stringify(keys), ...(g.params ?? []), ...(when?.params ?? [])],
  };
}

/**
 * After the objects are deleted: bodies keep their row `deleting` with `deleted_at` (the
 * quarantine the writer guard reads); other kinds drop it.
 */
export function settle(s: MarkScope, keys: readonly string[], quarantine: boolean): SqlStatement {
  const g = lease(s);
  const where = `site_id = ? AND kind = ? AND state = 'deleting' AND deleted_at IS NULL
  AND key IN (SELECT value FROM json_each(?)) AND ${g.sql}`;
  const params = [s.siteId, s.kind, JSON.stringify(keys), ...(g.params ?? [])];
  return quarantine
    ? {
        sql: `UPDATE gc_objects SET deleted_at = ? WHERE ${where}`,
        params: [iso(s.now), ...params],
      }
    : { sql: `DELETE FROM gc_objects WHERE ${where}`, params };
}

/** Bodies whose quarantine is over: their rows go (the sweeper's own clean-up). */
export function endQuarantine(s: Omit<MarkScope, "kind">, quarantineMs: number): SqlStatement {
  const g = leased(s.siteId, s.token);
  return {
    sql: `DELETE FROM gc_objects WHERE site_id = ? AND kind = 'body' AND state = 'deleting'
  AND deleted_at IS NOT NULL AND deleted_at < ? AND ${g.sql}`,
    params: [s.siteId, iso(s.now - quarantineMs), ...(g.params ?? [])],
  };
}

/** Deletes `keys`, in chunks under D1's 100 bound parameters (decision 8). */
export async function deleteObjects(blobs: BlobStore, keys: readonly string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 90) {
    const chunk = keys.slice(i, i + 90);
    if (blobs.deleteMany) await blobs.deleteMany(chunk);
    else for (const key of chunk) await blobs.delete(key);
  }
}
