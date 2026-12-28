/**
 * The publish pointer across a push (`importSite` with `published: "target"`). A site's
 * `publishedSnapshotId` is production: Studio moves it through an approved publish or rollback.
 * A push copies content, so once the deployment has published, the written site node keeps the
 * deployment's pointer instead of the local copy's (which may predate a later publish). The same
 * rewrite keeps the target's `history` setting (RFC-0059 §4.4, #677) in every import but a pull.
 */
import type { Site } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { canonicalJson, nodeHash } from "./hash.ts";
import { markPublished } from "./squash/pointer.ts";
import type { NodeRow } from "./sync-bundle.ts";

const VOLATILE = new Set(["rev", "updatedAt"]);

/**
 * A node body without the fields a write always changes, for "same content" comparisons (also
 * `restoreBundle`'s).
 */
export function stableJson(node: object): string {
  return canonicalJson(
    Object.fromEntries(Object.entries(node).filter(([key]) => !VOLATILE.has(key))),
  );
}

/** What a written site node keeps of the target's (`CopySiteOptions`). */
export interface TargetKeeps {
  /** `published: "target"`: the publish pointer, once the target has one. */
  readonly published: boolean;
  /** RFC-0059 §4.4: `history`, a person's setting an import never turns on, off or changes. */
  readonly history: boolean;
}

/**
 * `rows` with the site node rewritten to carry the target's `publishedSnapshotId` and `history`,
 * as `keep` says. When that makes it equal to the target's row in everything but rev and
 * timestamps, the target's row is used as is (no spurious change); otherwise the rev moves past
 * both, so a Studio edit holding the target's rev fails its compare-and-swap instead of
 * overwriting. A target without the site takes the bundle's row as it is.
 */
export async function keepTargetSettings(
  rows: readonly NodeRow[],
  target: readonly NodeRow[],
  siteId: string,
  keep: TargetKeeps,
): Promise<NodeRow[]> {
  const isSite = (n: NodeRow) => n.kind === "site" && n.id === siteId;
  const dst = target.find(isSite);
  const src = rows.find(isSite);
  if (!dst || !src) return [...rows];
  const dstSite = JSON.parse(dst.body) as Site;
  const srcSite = JSON.parse(src.body) as Site;
  const merged: Site = { ...srcSite };
  if (keep.published && dstSite.publishedSnapshotId)
    merged.publishedSnapshotId = dstSite.publishedSnapshotId;
  if (keep.history) {
    if (dstSite.history) merged.history = dstSite.history;
    else delete merged.history;
  }
  if (stableJson(merged) === stableJson(srcSite)) return [...rows];
  let row: NodeRow = dst;
  if (stableJson(merged) !== stableJson(dstSite)) {
    const next: Site = { ...merged, rev: Math.max(src.rev, dst.rev) + 1 };
    row = { ...src, rev: next.rev, hash: await nodeHash(next), body: canonicalJson(next) };
  }
  return rows.map((n) => (isSite(n) ? row : n));
}

/**
 * For the batch that writes `rows`: the snapshot the site node points at was live, so the squash
 * keeps it (`snapshots.published`); and the batch fails (NOT NULL, `GcInProgressError`: import
 * again) when a squash folded that snapshot after the import was planned (RFC-0059 §4.4, #677).
 */
export function importedPointer(siteId: string, rows: readonly NodeRow[]): SqlStatement[] {
  const site = rows.find((n) => n.kind === "site" && n.id === siteId);
  const id = site && (JSON.parse(site.body) as Site).publishedSnapshotId;
  if (!id) return [];
  return [
    {
      sql: `INSERT INTO gc_objects (site_id, kind, key, state, marked_at)
SELECT ?, 'bucket', 'squash:pointer', NULL, '' WHERE EXISTS (
  SELECT 1 FROM snapshots WHERE id = ? AND squashed_into IS NOT NULL)`,
      params: [siteId, id],
    },
    markPublished(siteId, id),
  ];
}
