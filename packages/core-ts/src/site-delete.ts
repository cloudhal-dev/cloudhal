/**
 * RFC-0034 §2: deleting one site of a multi-site installation, whole and on its own.
 *
 * Every table keyed by `site_id` is listed in `SITE_TABLES`; a test fails when a migration adds a
 * `site_id` table that is missing here, so a new feature cannot leave rows behind. Rows go in
 * chunks (D1 has no interactive transactions and limits a query's duration), the site node last,
 * so an interrupted delete leaves the site listed and running it again finishes the job.
 *
 * Objects go first and rows after, so a delete that runs out of its object budget (`maxObjects`,
 * answering `more`) leaves the site listed and whole in SQL; running it again goes on. The site's
 * own prefixes go: media, snapshot bundles, render and index packs, and its node bodies under
 * `nodes/<siteId>/` (RFC-0059 §4.3). Global bodies (`nodes/<hash>.json`) may be shared with other
 * sites and stay.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { canonicalJson } from "./hash.ts";
import { nodeBodyPrefix } from "./node-bodies.ts";

/** Tables keyed by `site_id`, in deletion order. `nodes` comes last on purpose. */
export const SITE_TABLES = [
  "site_hosts",
  "site_members",
  "export_grants",
  "search_links",
  "search_index",
  "search_index_cjk",
  "search_state",
  "entry_list_values",
  "entry_list_state",
  "ai_usage",
  "ai_settings",
  "body_proposals",
  "page_proposals",
  "release_items",
  "releases",
  "automations",
  "schedule_runs",
  "schedule_settings",
  "comment_purge_queue",
  "comment_bans",
  "comment_reports",
  "comment_events",
  "commenter_emails",
  "comments",
  "comment_threads",
  "comment_secrets",
  "comment_settings",
  "form_secrets",
  "form_settings",
  "live_settings",
  "analytics_events",
  "analytics_rollup_runs",
  "analytics_daily",
  "analytics_settings",
  "media_uploads",
  "asset_refs",
  "entry_refs",
  "entry_refs_state",
  "node_history",
  "gc_moves",
  "gc_objects",
  "gc_state",
  "bucket_blobs",
  "snapshot_buckets",
  "snapshot_hash_bytes",
  "media_blobs",
  "approvals",
  "audit",
  "snapshots",
  "site_dirty",
  "snapshot_recorder",
  "site_import_nodes",
  "site_import_bodies",
  "site_imports",
  "nodes",
] as const;

const CHUNK = 2000;

export interface DeleteSiteResult {
  readonly rows: number;
  readonly objects: number;
  /** The object budget ran out: nothing of SQL was deleted yet; call again to go on. */
  readonly more?: true;
}

export interface DeleteSiteOptions {
  /** Objects one call deletes at most (absent: no bound). Rows go only once every object is gone. */
  readonly maxObjects?: number;
}

/** The site's own object prefixes, deleted before its rows. */
function sitePrefixes(siteId: string): string[] {
  return [
    `media/${siteId}/`,
    `bundles/${siteId}/`,
    `packs/${siteId}/`,
    `index/${siteId}/`,
    nodeBodyPrefix(siteId),
  ];
}

async function deleteRows(sql: SqlDriver, table: string, where: string, params: string[]) {
  let total = 0;
  for (;;) {
    const r = await sql.run(
      `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${CHUNK})`,
      params,
    );
    total += r.changes;
    if (r.changes < CHUNK) return total;
  }
}

/** Deletes up to `budget` objects under `prefix`; the count, and whether some are left. */
async function deletePrefix(
  blobs: BlobStore,
  prefix: string,
  budget: number,
): Promise<{ n: number; left: boolean }> {
  let n = 0;
  while (n < budget) {
    const limit = Math.min(1000, budget - n);
    const keys = blobs.listPage
      ? (await blobs.listPage(prefix, { limit })).objects.map((o) => o.key)
      : (await blobs.list(prefix)).slice(0, limit);
    if (keys.length === 0) return { n, left: false };
    if (blobs.deleteMany) await blobs.deleteMany(keys);
    else for (const key of keys) await blobs.delete(key);
    n += keys.length;
  }
  const rest = blobs.listPage
    ? (await blobs.listPage(prefix, { limit: 1 })).objects
    : await blobs.list(prefix);
  return { n, left: rest.length > 0 };
}

/** Removes every row and object of `siteId`, then drops it from its project (deleting an empty one). */
export async function deleteSiteData(
  to: { sql: SqlDriver; blobs: BlobStore },
  siteId: string,
  options: DeleteSiteOptions = {},
): Promise<DeleteSiteResult> {
  if (siteId.length > 48 || !/^[a-z]+_[A-Za-z0-9]{6,32}$/.test(siteId))
    throw new Error(`invalid site id ${siteId}`);
  let objects = 0;
  const max = options.maxObjects ?? Number.POSITIVE_INFINITY;
  for (const prefix of sitePrefixes(siteId)) {
    const { n, left } = await deletePrefix(to.blobs, prefix, max - objects);
    objects += n;
    if (left) return { rows: 0, objects, more: true };
  }
  const site = await to.sql.get<{ body: string }>(
    "SELECT body FROM nodes WHERE site_id = ? AND kind = 'site'",
    [siteId],
  );
  const projectId = site ? (JSON.parse(site.body) as { projectId?: string }).projectId : undefined;
  let rows = 0;
  for (const table of SITE_TABLES)
    rows +=
      table === "nodes"
        ? (await deleteRows(to.sql, table, "site_id = ? AND kind <> 'site'", [siteId])) +
          (await deleteRows(to.sql, table, "site_id = ?", [siteId]))
        : await deleteRows(to.sql, table, "site_id = ?", [siteId]);
  if (projectId) rows += await dropFromProject(to.sql, projectId, siteId);
  return { rows, objects };
}

async function dropFromProject(sql: SqlDriver, projectId: string, siteId: string) {
  const row = await sql.get<{ body: string; rev: number }>(
    "SELECT body, rev FROM projects WHERE id = ?",
    [projectId],
  );
  if (!row) return 0;
  const project = JSON.parse(row.body) as { siteIds: string[]; rev: number; updatedAt: string };
  const siteIds = project.siteIds.filter((id) => id !== siteId);
  if (siteIds.length === project.siteIds.length) return 0;
  if (siteIds.length === 0)
    return (await sql.run("DELETE FROM projects WHERE id = ? AND rev = ?", [projectId, row.rev]))
      .changes;
  const at = new Date().toISOString();
  const next = { ...project, siteIds, rev: row.rev + 1, updatedAt: at };
  return (
    await sql.run(
      "UPDATE projects SET body = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?",
      [canonicalJson(next), next.rev, at, projectId, row.rev],
    )
  ).changes;
}
