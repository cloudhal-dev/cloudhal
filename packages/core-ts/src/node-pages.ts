/**
 * Whole-site reads of node bodies, a page at a time (#907).
 *
 * D1 ends a query whose result is over 50 MB ("D1 query result exceeded the maximum response size
 * limit of 50 MB", since 2026-11-04; limits read 2026-12-28), and the answer's text and its parsed
 * rows also share the isolate's 128 MB. One read of every entry reaches the first at about 1,000
 * long posts in three locales (≈51 KB each, RFC-0059), so the reads that can name a whole site
 * come in pages.
 *
 * A page is a statement of its own and there is no transaction, so a list is not one point in time
 * across pages. It pages by `(created_at, id)`, which no write changes: a node edited meanwhile is
 * listed once, one created meanwhile comes last. A reader that needs one point in time checks
 * hashes instead (`store/snapshot-rows.ts`). Sites within one page are read as before: one
 * statement, one point in time.
 */
import type { SqlDriver } from "@cloudhal/storage";
import type { Cond } from "./node-sql.ts";
import type { NodeKind } from "./nodes.ts";

/**
 * Bodies per read: about 25 MB of long three-locale posts, half of D1's limit, so the average body
 * may be twice that size. Pages cost one query each: 10,000 entries are 21 of the 1,000 an
 * invocation has on Workers Free.
 */
export const BODIES_PER_READ = 500;

export interface NodeText {
  readonly body: string;
  readonly hash: string;
}

export interface NodeQuery {
  readonly siteId: string;
  readonly kind: NodeKind;
  /** Narrows the nodes; asked again on every page. */
  readonly where?: Cond | undefined;
  /** Default `BODIES_PER_READ`. */
  readonly perRead?: number | undefined;
}

/** A site's nodes of a kind, oldest first. */
export async function nodeTexts(sql: SqlDriver, q: NodeQuery): Promise<NodeText[]> {
  const { siteId, kind, where, perRead = BODIES_PER_READ } = q;
  const out: NodeText[] = [];
  let after: { created_at: string; id: string } | undefined;
  for (;;) {
    const rows: { id: string; created_at: string; hash: string; body: string }[] = await sql.all(
      `SELECT id, created_at, hash, body FROM nodes WHERE site_id = ? AND kind = ?${
        where ? ` AND (${where.sql})` : ""
      }${after ? " AND (created_at, id) > (?, ?)" : ""} ORDER BY created_at, id LIMIT ?`,
      [
        siteId,
        kind,
        ...(where?.params ?? []),
        ...(after ? [after.created_at, after.id] : []),
        perRead,
      ],
    );
    for (const { body, hash } of rows) out.push({ body, hash });
    after = rows.at(-1);
    if (rows.length < perRead) return out;
  }
}

/** `nodeTexts`, parsed. */
export async function listNodes<T>(sql: SqlDriver, q: NodeQuery): Promise<T[]> {
  return (await nodeTexts(sql, q)).map((r) => JSON.parse(r.body) as T);
}
