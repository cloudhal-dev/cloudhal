/**
 * #641 (#638 0.2): rollback's ancestry check walks `snapshots.parent_id` in SQL and reads no body.
 * Same answers as the old walk: strict ancestors only, a missing snapshot ends the chain, a cycle
 * ends the walk. Run on better-sqlite3 and Miniflare D1 (D1 runs the recursive CTE too).
 */
import type { SqlDriver } from "@cloudhal/storage";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { isAncestor } from "../src/store/snapshots.ts";

/** Snapshot rows with only what the walk reads; `body` is a stub it must never need. */
async function chain(sql: SqlDriver, links: readonly [string, string | null][]) {
  for (let i = 0; i < links.length; i += 500)
    await sql.batch(
      links.slice(i, i + 500).map(([id, parent]) => ({
        sql: "INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at) VALUES (?, 'site_a', ?, 1, 'not json', '2026-12-09T00:00:00Z')",
        params: [id, parent],
      })),
    );
}

function ancestrySuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`isAncestor (${name})`, () => {
    it("answers as the old walk did, without parsing a body", async () => {
      const sql = await open();
      await chain(sql, [
        ["s1", null],
        ["s2", "s1"],
        ["s3", "s2"],
        ["s4", "s3"],
        ["other", "s1"],
        ["orphan", "gone"],
        ["x", "y"],
        ["y", "x"],
      ]);
      expect(await isAncestor(sql, "s1", "s4")).toBe(true);
      expect(await isAncestor(sql, "s3", "s4")).toBe(true);
      expect(await isAncestor(sql, "s4", "s4")).toBe(false); // strict
      expect(await isAncestor(sql, "s4", "s1")).toBe(false); // a descendant is not an ancestor
      expect(await isAncestor(sql, "other", "s4")).toBe(false); // a sibling branch
      expect(await isAncestor(sql, "gone", "orphan")).toBe(true); // the old walk read parentId first
      expect(await isAncestor(sql, "s1", "orphan")).toBe(false); // a missing snapshot ends it
      expect(await isAncestor(sql, "s1", "nope")).toBe(false);
      expect(await isAncestor(sql, "s1", "x")).toBe(false); // a cycle ends the walk
      expect(await isAncestor(sql, "x", "x")).toBe(true); // x is y's parent, y is x's
    });

    it("walks a long chain", async () => {
      const sql = await open();
      // c0 ← c1 ← … ← c2999 in one statement: 3,000 single inserts took ~22 s of a 30 s budget on
      // a loaded CI runner's Miniflare D1 (#814). The walk under test is the same.
      await chain(sql, [["c0", null]]);
      await sql.run(
        `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2999)
         SELECT 'c' || i, 'site_a', 'c' || (i - 1), 1, 'not json', '2026-12-09T00:00:00Z' FROM n`,
      );
      expect(await sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM snapshots")).toEqual({
        n: 3000,
      });
      expect(await isAncestor(sql, "c0", "c2999")).toBe(true);
      expect(await isAncestor(sql, "c2999", "c0")).toBe(false);
    });
  });
}

ancestrySuite("better-sqlite3", async () => {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  return sql;
});

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  ancestrySuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    const sql = new D1Driver(d1.db);
    await migrate(sql, migrations);
    return sql;
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});
