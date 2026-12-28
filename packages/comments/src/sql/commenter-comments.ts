/**
 * Every comment of one commenter (their export). Split from `store.ts`.
 *
 * The ids first, then the rows `COMMENTS_PER_READ` at a time: D1 ends a query whose result is over
 * 50 MB (since 2026-11-04; limits read 2026-12-28), and one read of everything reached that at
 * about 2,500 comments of the longest text (#907).
 */
import type { Comment } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { type CommentRow, toComment } from "./rows.ts";

/** At most about 20 MB a read: a text of 5,000 characters is up to 20 KB. */
export const COMMENTS_PER_READ = 1_000;

/** Oldest first. A comment erased between the reads no longer has the address and is left out. */
export async function commenterComments(
  sql: SqlDriver,
  siteId: string,
  commenterId: string,
  perRead: number = COMMENTS_PER_READ,
): Promise<Comment[]> {
  const ids = await sql.all<{ id: string }>(
    "SELECT id FROM comments WHERE site_id = ? AND email_id = ? ORDER BY created_at, id",
    [siteId, commenterId],
  );
  const out: Comment[] = [];
  for (let i = 0; i < ids.length; i += perRead) {
    const page = ids.slice(i, i + perRead).map((r) => r.id);
    const rows = await sql.all<CommentRow>(
      `SELECT * FROM comments WHERE id IN (SELECT value FROM json_each(?)) AND +email_id = ?
         AND +site_id = ? ORDER BY created_at, id`,
      [JSON.stringify(page), commenterId, siteId],
    );
    out.push(...rows.map(toComment));
  }
  return out;
}
