/**
 * Migration 0054 (RFC-0059, amendment of 2026-12-28, A1 and A7, #941) on every database Cloudhal
 * runs on: rows that were there before, and an older build that goes on writing afterwards.
 */
import { afterAll, describe, expect, it } from "vitest";
import { migrations } from "../migrations/index.ts";
import { migrate } from "../src/migrate.ts";
import { BetterSqlite3Driver } from "../src/sql/better-sqlite3.ts";
import { D1Driver } from "../src/sql/d1.ts";
import { createMiniflareD1, createMiniflareDoSqlite } from "../src/testing.ts";
import type { SqlDriver } from "../src/types.ts";

const NAME = "0054_site_dirty";
/** What a build before 0054 runs: its statements name their columns, so they know no `marked`. */
const OLD_INSERT =
  "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, '{}', 't', 't')";
const OLD_UPDATE =
  "UPDATE nodes SET key = ?, rev = ?, hash = ?, body = ?, updated_at = ? WHERE id = ? AND kind = ? AND rev = ?";
const NEW_INSERT =
  "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at, marked) VALUES (?, ?, ?, ?, 1, ?, '{}', 't', 't', ?)";
const FOUND = "SELECT id FROM nodes WHERE site_id = ? AND marked IS NOT hash ORDER BY id";

const HOUR = 3_600_000;
const upTo = migrations.filter((m) => m.name <= NAME);

function siteDirtySuite(label: string, open: () => Promise<{ sql: SqlDriver; done(): unknown }>) {
  it(`a database with rows, and an older build that still writes (${label})`, async () => {
    const { sql, done } = await open();
    try {
      await migrate(
        sql,
        migrations.filter((m) => m.name < NAME),
      );
      for (const site of ["site_a", "site_b"]) {
        await sql.run(OLD_INSERT, [site, site, "site", site, "h1"]);
        await sql.run(OLD_INSERT, [`page_${site}`, site, "page", "/", "h1"]);
      }
      await sql.run(
        "INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at) VALUES ('snap_1', 'site_a', NULL, 1, '{}', 't')",
      );
      const from = Date.now();
      expect((await migrate(sql, upTo)).applied).toEqual([NAME]);

      // Every site starts as "anything may have changed", with a token of its own, for an hour.
      const marks = await sql.all<{ hash: string; at: string; [k: string]: unknown }>(
        "SELECT * FROM site_dirty ORDER BY site_id",
      );
      expect(marks).toMatchObject([
        { site_id: "site_a", node_id: "*", actor: null },
        { site_id: "site_b", node_id: "*", actor: null },
      ]);
      expect(new Set(marks.map((m) => m.hash)).size).toBe(2);
      for (const m of marks) {
        expect(m.hash).toMatch(/^[0-9a-f]{32}$/);
        // The same text form as the store's `toISOString()`, so the two compare as text.
        expect(m.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
        expect(Date.parse(m.at)).toBeGreaterThan(from + HOUR - 60_000);
        expect(Date.parse(m.at)).toBeLessThan(Date.now() + HOUR + 60_000);
      }
      expect(await sql.get("SELECT working FROM snapshots")).toEqual({ working: null });

      // The rows of before are unstamped. So are an older build's writes from here on: a new row,
      // and a new version of a row this build had stamped.
      const found = async () => (await sql.all<{ id: string }>(FOUND, ["site_a"])).map((r) => r.id);
      expect(await found()).toEqual(["page_site_a", "site_a"]);
      await sql.run("UPDATE nodes SET marked = hash WHERE site_id = 'site_a'");
      expect(await found()).toEqual([]);
      await sql.run(NEW_INSERT, ["page_new", "site_a", "page", "/new", "h1", "h1"]);
      expect(await found()).toEqual([]);
      await sql.run(OLD_INSERT, ["page_old", "site_a", "page", "/old", "h1"]);
      const old = ["/new", 2, "h2", "{}", "t2", "page_new", "page", 1];
      expect((await sql.run(OLD_UPDATE, old)).changes).toBe(1);
      expect(await found()).toEqual(["page_new", "page_old"]);

      // The partial index answers it: the cost is the rows found, not the site.
      const plan = await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${FOUND}`, ["site_a"]);
      expect(plan.map((p) => p.detail).join(" ")).toContain("nodes_unmarked");
    } finally {
      await done();
    }
  });
}

describe("0054_site_dirty (RFC-0059, amendment A1, #941)", () => {
  siteDirtySuite("sqlite", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    return { sql, done: () => sql.close() };
  });

  describe.skipIf(process.env.CLOUDHAL_TEST_SKIP_MINIFLARE === "1")("Miniflare", () => {
    let object: Awaited<ReturnType<typeof createMiniflareDoSqlite>> | undefined;
    afterAll(() => object?.dispose());

    siteDirtySuite("d1", async () => {
      const { db, dispose } = await createMiniflareD1();
      return { sql: new D1Driver(db), done: dispose };
    });
    siteDirtySuite("durable object", async () => {
      object ??= await createMiniflareDoSqlite();
      return { sql: object.driver("site-dirty"), done: () => {} };
    });
  });
});
