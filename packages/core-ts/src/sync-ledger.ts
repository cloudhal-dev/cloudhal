/**
 * The media ledger writes of an import (RFC-0004 §4.7), planned with the rest before the first
 * write (`prepareImport`), so applying them cannot fail on the bundle's data: a `stored` row for
 * each listed content and a `purged` row for each takedown (`listedMedia` checked every field).
 * The bundle's snapshots hold their media through their buckets (`bucket_blobs`, recorded by the
 * `snapshots.blobs` job; nothing writes `snapshot_blobs` since RFC-0059 3a-E, #769). Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";
import type { BundleMedia, BundlePurge, SiteBundleV1 } from "./sync-bundle.ts";

function storedRow(siteId: string, m: BundleMedia, ts: string): SqlStatement {
  return {
    sql: `INSERT INTO media_blobs (site_id, sha256, bytes, media_type, state, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'stored', ?, ?)
          ON CONFLICT (site_id, sha256) DO UPDATE SET state = 'stored', updated_at = excluded.updated_at
          WHERE media_blobs.state IN ('uploading', 'deleting')`,
    params: [siteId, m.sha256, m.bytes, m.mediaType, ts, ts],
  };
}

function purgedRow(siteId: string, p: BundlePurge, ts: string): SqlStatement {
  return {
    sql: `INSERT INTO media_blobs (site_id, sha256, bytes, media_type, state, purge_reason, purge_legal, purged_by, purged_at, created_at, updated_at)
          VALUES (?, ?, 0, 'application/octet-stream', 'purged', ?, ?, ?, ?, ?, ?)
          ON CONFLICT (site_id, sha256) DO UPDATE SET state = 'purged', lease_until = NULL,
            purge_reason = excluded.purge_reason, purge_legal = excluded.purge_legal,
            purged_by = excluded.purged_by, purged_at = excluded.purged_at, updated_at = excluded.updated_at`,
    params: [
      siteId,
      p.sha256,
      p.reason.slice(0, 1000),
      p.legal ? 1 : 0,
      p.by.slice(0, 200),
      p.at,
      ts,
      ts,
    ],
  };
}

/** Ledger rows for the bundle's media and takedowns. */
export function planLedger(
  bundle: Pick<SiteBundleV1, "siteId" | "media" | "purged">,
): SqlStatement[] {
  const { siteId } = bundle;
  const ts = new Date().toISOString();
  return [
    ...(bundle.media ?? []).map((m) => storedRow(siteId, m, ts)),
    ...(bundle.purged ?? []).map((p) => purgedRow(siteId, p, ts)),
  ];
}
