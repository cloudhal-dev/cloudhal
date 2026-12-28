/**
 * The publish pointer and the squash (RFC-0059 §4.4, #677). Every write that moves a site's
 * `publishedSnapshotId` carries two things in its own batch: a guard that the snapshot still has
 * its tree, so the squash cannot fold it between the check and the flip, and the mark that it was
 * live (`snapshots.published = 1`), which keeps it from ever being folded. The fold's UPDATE has
 * the mirror of both (`fold.ts`), so whichever batch lands first, the other one changes nothing.
 */
import type { Site } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { SnapshotSquashedError } from "../errors.ts";
import type { Cond } from "../node-sql.ts";

/** The snapshot that `id` was folded into; undefined when it was not (or does not exist). */
export async function squashedInto(sql: SqlDriver, id: string): Promise<string | undefined> {
  const row = await sql.get<{ target: string | null }>(
    "SELECT squashed_into AS target FROM snapshots WHERE id = ?",
    [id],
  );
  return row?.target ?? undefined;
}

/** Throws `SnapshotSquashedError` when `id` was folded into another snapshot. */
export async function assertNotSquashed(sql: SqlDriver, id: string): Promise<void> {
  const target = await squashedInto(sql, id);
  if (target !== undefined) throw new SnapshotSquashedError(id, target);
}

/** `published = 1` on `id`, when `when` holds. */
export function markPublished(siteId: string, id: string, when?: Cond): SqlStatement {
  return {
    sql: `UPDATE snapshots SET published = 1 WHERE id = ? AND site_id = ?${when ? ` AND ${when.sql}` : ""}`,
    params: [id, siteId, ...(when?.params ?? [])],
  };
}

export interface PointerMove {
  /** For the site's CAS: the snapshot was not folded. */
  readonly guard: Cond;
  /** For the same batch, anchored on the site as written. */
  statements(written: Cond): SqlStatement[];
  /** After a lost CAS: throws when the squash is why. */
  diagnose(): Promise<void>;
}

/** What a site write that points production at another snapshot adds; undefined for any other. */
export function pointerMove(
  sql: SqlDriver,
  next: Site,
  stored: Pick<Site, "publishedSnapshotId"> | undefined,
): PointerMove | undefined {
  const id = next.publishedSnapshotId;
  if (!id || id === stored?.publishedSnapshotId) return undefined;
  return {
    guard: {
      sql: "NOT EXISTS (SELECT 1 FROM snapshots WHERE id = ? AND squashed_into IS NOT NULL)",
      params: [id],
    },
    statements: (written) => [markPublished(next.id, id, written)],
    diagnose: () => assertNotSquashed(sql, id),
  };
}
