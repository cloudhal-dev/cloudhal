/**
 * Which snapshot a rollback lands on. Its target must be an ancestor of the published one; a
 * target the squash folded (RFC-0059 §4.4, #677) has no nodes of its own, so the rollback goes to
 * the snapshot it was folded into, and only when the caller named that id: a client that does not
 * know about squash gets `snapshot_squashed`, never another version of the site.
 */
import type { Site } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { NotFoundError, SnapshotSquashedError } from "../errors.ts";
import { squashedInto } from "../squash/pointer.ts";
import { isAncestor } from "./snapshots.ts";

export interface RollbackOptions {
  /**
   * The snapshot the target was folded into (`squashedInto` in its header, and in the
   * `snapshot_squashed` refusal's details): the caller says it knows the rollback goes there.
   * Refused for a target that was not folded: whoever approved the call was shown that id.
   */
  readonly confirmSquashedInto?: string | undefined;
}

/** Why `confirmSquashedInto` is refused for a snapshot that has its own nodes. */
export const notFolded = (id: string): string =>
  `snapshot ${id} was not folded into another one: leave confirmSquashedInto out to roll back to it`;

export async function rollbackTarget(
  sql: SqlDriver,
  site: Site,
  targetId: string,
  options: RollbackOptions = {},
): Promise<string> {
  const live = site.publishedSnapshotId;
  if (!live) throw new Error("site has no published snapshot to roll back from");
  const row = await sql.get<{ site_id: string }>("SELECT site_id FROM snapshots WHERE id = ?", [
    targetId,
  ]);
  const into = row?.site_id === site.id ? await squashedInto(sql, targetId) : undefined;
  if (into === live)
    throw new Error(
      `snapshot ${targetId} was folded into ${into}, which is live already: it is not an ancestor to roll back to`,
    );
  if (into !== undefined && options.confirmSquashedInto !== into)
    throw new SnapshotSquashedError(targetId, into);
  if (into === undefined && options.confirmSquashedInto !== undefined)
    throw new Error(notFolded(targetId));
  const target = into ?? targetId;
  if (!(await isAncestor(sql, target, live)))
    throw new Error(
      `snapshot ${target} is not an ancestor of the published snapshot ${site.publishedSnapshotId}`,
    );
  // A rollback may move held nodes: their releases become conflicts when they run (§6.2).
  if (row?.site_id !== site.id) throw new NotFoundError("snapshot", targetId);
  return target;
}
