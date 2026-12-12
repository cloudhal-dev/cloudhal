/**
 * Media garbage collection (RFC-0004 §4.5, ADR-0020; roots from RFC-0059 §4.2, #763). Run by
 * `cloudhal media gc`; no cron calls it.
 *
 * A blob of `media_blobs` is held, and never collected, while any of these names it:
 * - an upload lease (`lease_until` in the future);
 * - an asset node of the working copy (`nodes.key` is the asset's SHA-256);
 * - a snapshot bucket (`bucket_blobs`): every tree record that refers to the asset;
 * - a release that may still publish (`release_items.blob_sha`): pinning holds an asset's blob
 *   even after its node is deleted, so a draft or scheduled release never loses it (#763). Every
 *   state but `published`, `failed` and `canceled` counts, since `conflict` can be re-pinned and
 *   `missed`/`expired` run again on "Publish now" (over-retention is safe).
 *
 * Buckets are a snapshot's only media root since 3a-E stopped reading `snapshot_blobs` (#769), so a site
 * whose roots are incomplete is not collected at all (`mediaSkipReason`): a snapshot without a
 * tree, one whose tree could not be built (`root = 'invalid'`), or a bucket whose `bucket_blobs`
 * rows the `snapshots.blobs` job has not recorded yet. The result says why (`skipped`).
 *
 * The rest is collected once its row is older than the grace (24 h by default). Each step is one
 * statement: mark `deleting` (conditional on still being unheld), delete the object, drop the row.
 * A crash after the first step is finished by the next run. Worker-safe.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { mediaSkipReason } from "./gc/state.ts";
import { mediaBlobKey } from "./media/stage.ts";

export interface GcResult {
  /** Content whose bytes were deleted (or would be, on a dry run). */
  readonly collected: string[];
  readonly dryRun: boolean;
  /** Why nothing was collected: the site's media roots are incomplete (`mediaSkipReason`). */
  readonly skipped?: string;
}

export interface MediaGcOptions {
  readonly graceHours?: number;
  readonly limit?: number;
  readonly dryRun?: boolean;
}

/** Release states that can no longer publish: their pinned blobs are not roots. */
const FINISHED_RELEASES = "'published', 'failed', 'canceled'";

/** The condition a `media_blobs` row must meet to be collected (params: grace, now). */
const UNHELD = `state IN ('uploading', 'stored') AND updated_at < ? AND (lease_until IS NULL OR lease_until < ?)
      AND NOT EXISTS (SELECT 1 FROM nodes n WHERE n.site_id = media_blobs.site_id AND n.kind = 'asset' AND n.key = media_blobs.sha256)
      AND NOT EXISTS (SELECT 1 FROM bucket_blobs bb WHERE bb.site_id = media_blobs.site_id AND bb.sha256 = media_blobs.sha256)
      AND NOT EXISTS (SELECT 1 FROM release_items ri JOIN releases r ON r.id = ri.release_id
        WHERE ri.site_id = media_blobs.site_id AND ri.blob_sha = media_blobs.sha256 AND r.state NOT IN (${FINISHED_RELEASES}))`;

/**
 * Deletes the bytes of content nothing holds, older than the grace period, at most `limit` (100,
 * at most 1,000) a run.
 */
export async function collectMediaGarbage(
  k: { readonly sql: SqlDriver; readonly blobs: BlobStore; stamp(): string },
  siteId: string,
  opts: MediaGcOptions = {},
): Promise<GcResult> {
  const skipped = await mediaSkipReason(k.sql, siteId);
  if (skipped) return { collected: [], dryRun: opts.dryRun === true, skipped };
  const now = k.stamp();
  const grace = new Date(Date.parse(now) - (opts.graceHours ?? 24) * 3_600_000).toISOString();
  const rows = await k.sql.all<{ sha256: string; state: string }>(
    `SELECT sha256, state FROM media_blobs WHERE site_id = ? AND (state = 'deleting' OR (${UNHELD})) ORDER BY updated_at LIMIT ?`,
    [siteId, grace, now, Math.min(Math.max(1, opts.limit ?? 100), 1000)],
  );
  if (opts.dryRun) return { collected: rows.map((r) => r.sha256), dryRun: true };
  const collected: string[] = [];
  for (const row of rows) {
    if (row.state !== "deleting") {
      const r = await k.sql.run(
        `UPDATE media_blobs SET state = 'deleting', updated_at = ? WHERE site_id = ? AND sha256 = ? AND ${UNHELD}`,
        [now, siteId, row.sha256, grace, now],
      );
      if (r.changes !== 1) continue; // leased or referenced since the scan
    }
    await k.blobs.delete(mediaBlobKey(siteId, row.sha256));
    await k.sql.run(
      "DELETE FROM media_blobs WHERE site_id = ? AND sha256 = ? AND state = 'deleting'",
      [siteId, row.sha256],
    );
    collected.push(row.sha256);
  }
  return { collected, dryRun: false };
}
