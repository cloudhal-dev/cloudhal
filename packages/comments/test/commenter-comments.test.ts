/**
 * #907: a commenter's export reads the ids once, then a page of rows per query, so no query can
 * return more than D1 answers (50 MB), however many comments one person wrote.
 */
import { migrate, migrations, type SqlValue } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { expect, it } from "vitest";
import { COMMENTS_PER_READ, commenterComments } from "../src/sql/commenter-comments.ts";

const SITE = "site_commenter01";
const WHO = "cmr_loud000001";

it("pages the rows and keeps the order", async () => {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  // 2,500 of one person, newest id first and three to a second; 5 of someone else.
  await sql.run(
    `INSERT INTO comments (id, site_id, node_id, source, author, body, status, labels, email_id, proof, hash, created_at, rev)
     WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 2505)
     SELECT 'cmt_' || printf('%08d', 9000 - i), ?, 'ent_1', 'native', '{"kind":"guest","name":"L"}', '{"text":"hi"}',
       'approved', '[]', CASE WHEN i <= 2500 THEN ? ELSE 'cmr_other00001' END, 'pow', 'h',
       strftime('%Y-%m-%dT%H:%M:%fZ', 1700000000 + i / 3, 'unixepoch'), 1 FROM k`,
    [SITE, WHO],
  );
  const sizes: number[] = [];
  const all = sql.all.bind(sql);
  sql.all = (async (q: string, params?: readonly SqlValue[]) => {
    const rows = await all(q, params);
    if (q.startsWith("SELECT *")) sizes.push(rows.length);
    return rows;
  }) as typeof sql.all;
  const got = await commenterComments(sql, SITE, WHO);
  expect(sizes).toEqual([COMMENTS_PER_READ, COMMENTS_PER_READ, 500]);
  const expected = await all<{ id: string }>(
    "SELECT id FROM comments WHERE email_id = ? ORDER BY created_at, id",
    [WHO],
  );
  expect(got.map((c) => c.id)).toEqual(expected.map((r) => r.id));
  await sql.close();
});
