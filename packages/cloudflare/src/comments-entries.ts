/**
 * What the hourly comments job asks about a site's entries (#923). It needs which commented entries
 * are gone, and three short fields of the published ones, so D1 answers with those: an entry's
 * body (about 50 KB for a long post in three locales) never reaches the Worker.
 */
import type { SqlDriver } from "@cloudhal/storage";

/**
 * Rows per read. A row is about 130 bytes, so a page's answer is about 260 KB; D1 still opens the
 * body of each entry it passes, which is what the page bounds. Pages count against the tick's
 * statements: 10,000 entries are 6 reads.
 */
export const ENTRY_FIELDS_PER_READ = 2000;

/** Ids per existence check: one JSON parameter of about 150 KB. */
const IDS_PER_READ = 5000;

/** Every site's id, oldest first. */
export async function siteIds(sql: SqlDriver): Promise<string[]> {
  const rows = await sql.all<{ id: string }>(
    "SELECT id FROM nodes WHERE kind = 'site' ORDER BY created_at, id",
  );
  return rows.map((r) => r.id);
}

/** Those of `ids` that are not an entry of the site (any more), in the order given. */
export async function missingEntries(
  sql: SqlDriver,
  siteId: string,
  ids: readonly string[],
): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_READ) {
    const rows = await sql.all<{ id: string }>(
      `SELECT j.value AS id FROM json_each(?) AS j WHERE NOT EXISTS (
         SELECT 1 FROM nodes AS n WHERE n.id = j.value AND n.site_id = ? AND n.kind = 'contentEntry'
       ) ORDER BY j.key`,
      [JSON.stringify(ids.slice(i, i + IDS_PER_READ)), siteId],
    );
    for (const r of rows) out.push(r.id);
  }
  return out;
}

/** What a thread's closing time is computed from (`ThreadEntry`). */
export interface PublishedEntryFields {
  readonly nodeId: string;
  readonly collection: string;
  readonly publishedAt: string | null;
}

/**
 * The published entries of `collections`, oldest first, a page at a time. Pages follow
 * `(created_at, id)`, which no write changes and an index holds, so an entry edited meanwhile is
 * still seen once.
 */
export async function* publishedEntryFields(
  sql: SqlDriver,
  siteId: string,
  collections: readonly string[],
  perRead: number = ENTRY_FIELDS_PER_READ,
): AsyncGenerator<PublishedEntryFields[]> {
  if (collections.length === 0) return;
  let after: { created_at: string; id: string } | undefined;
  for (;;) {
    const rows: {
      id: string;
      created_at: string;
      collection: string;
      published_at: string | null;
    }[] = await sql.all(
      `SELECT id, created_at, json_extract(body, '$.collection') AS collection,
         json_extract(body, '$.publishedAt') AS published_at
       FROM nodes WHERE site_id = ? AND kind = 'contentEntry'${
         after ? " AND (created_at, id) > (?, ?)" : ""
       } AND json_extract(body, '$.status') = 'published'
         AND json_extract(body, '$.collection') IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id LIMIT ?`,
      [
        siteId,
        ...(after ? [after.created_at, after.id] : []),
        JSON.stringify(collections),
        perRead,
      ],
    );
    if (rows.length > 0)
      yield rows.map((r) => ({
        nodeId: r.id,
        collection: r.collection,
        publishedAt: r.published_at,
      }));
    after = rows.at(-1);
    if (rows.length < perRead) return;
  }
}
