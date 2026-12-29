/**
 * What a fold reads (#969): its own snapshots, found by id, and nothing that grows with the
 * snapshots or the folds before it. A site's first squash folds its whole history, so a statement
 * that walks the site once per fold reads rows that grow with the square of its length.
 */
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { meteredD1, zeroCounts } from "../bench/site-history/meter.ts";
import { GC_BUDGETS } from "../src/gc/state.ts";
import { foldStatements } from "../src/squash/fold.ts";
import { runSquash } from "../src/squash/run.ts";
import { SiteGraphStore } from "../src/store.ts";
import { DAY, MINUTE, SquashWorld } from "../src/testing-squash-kit.ts";

/** Snapshots a session, its target included: one fold. */
const SESSION = 5;

/** A site with `sessions` agent sessions, copies of one snapshot, all old enough to fold. */
async function longHistory(sql: SqlDriver, slug: string, sessions: number): Promise<SquashWorld> {
  const blobs = new MemoryBlobStore();
  await new SiteGraphStore({ sql, blobs }).init();
  const w = await SquashWorld.make({ sql: () => sql, blobs: () => blobs }, slug);
  const { id } = await w.edit("First");
  const copies: [string, string][] = [];
  for (let s = 0; s < sessions; s++) {
    w.now += 30 * MINUTE;
    for (let i = 0; i < SESSION; i++) {
      w.now += MINUTE;
      copies.push([`snap_${slug}${copies.length}`, new Date(w.now).toISOString()]);
    }
  }
  await sql.run(
    `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes, published)
SELECT json_extract(c.value, '$[0]'), s.site_id, s.id, s.site_rev,
  json_set(s.body, '$.id', json_extract(c.value, '$[0]'), '$.createdAt', json_extract(c.value, '$[1]')),
  json_extract(c.value, '$[1]'), s.root, s.tree, s.node_count, s.body_bytes, 0
FROM snapshots s, json_each(?) c WHERE s.id = ?`,
    [JSON.stringify(copies), id],
  );
  w.now += 31 * DAY;
  return w;
}

describe("the rows a fold reads (#969)", () => {
  it("finds every snapshot by its id or by an index on what names it", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const w = await longHistory(sql, "plan", 2);
    const statements = foldStatements({
      siteId: w.siteId,
      token: "squash_test",
      after: "P30D",
      now: new Date(w.now),
      target: "snap_plan4",
      members: ["snap_plan0", "snap_plan1"],
    });
    const lookups: string[] = [];
    for (const s of statements) {
      const plan = await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s.sql}`, s.params);
      for (const { detail } of plan)
        if (/^(SCAN|SEARCH) (s|m|t|snapshots)\b/.test(detail) && !detail.includes("VIRTUAL TABLE"))
          lookups.push(detail);
    }
    const byId = /^SEARCH \w+ USING (COVERING )?INDEX sqlite_autoindex_snapshots_1 \(id=\?\)$/;
    const byName = /\(site_id=\? AND (squashed_into|migration_id)=\?\)$/;
    expect(lookups.filter((d) => !byId.test(d) && !byName.test(d))).toEqual([]);
    // The marks' two reads of the trees, the folded rows and their target; the two that name one.
    expect(lookups.filter((d) => byId.test(d))).toHaveLength(4);
    expect(lookups.filter((d) => byName.test(d))).toHaveLength(2);
    await sql.close();
  });

  onMiniflare("the rows of a first squash on D1", () => {
    let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
    afterAll(() => d1?.dispose());

    it("the last fold reads as much as the first, and a longer history no more a snapshot", {
      timeout: 60_000,
    }, async () => {
      d1 = await createMiniflareD1();
      const counts = zeroCounts();
      const plain = new D1Driver(d1.db);
      const metered = new D1Driver(meteredD1(d1.db, counts));
      const perSnapshot: number[] = [];
      for (const sessions of [20, 80]) {
        const w = await longHistory(plain, `rows${sessions}`, sessions);
        const folds: number[] = [];
        // The rows of each fold's batch: the marks and the UPDATE.
        const sql: SqlDriver = {
          name: metered.name,
          get: (q, p) => metered.get(q, p),
          all: (q, p) => metered.all(q, p),
          run: (q, p) => metered.run(q, p),
          exec: (q) => metered.exec(q),
          close: async () => {},
          batch: async (s) => {
            const before = counts.d1Read;
            const r = await metered.batch(s);
            if (s.some((x) => x.sql.startsWith("UPDATE snapshots SET tree = NULL")))
              folds.push(counts.d1Read - before);
            return r;
          },
        };
        const started = counts.d1Read;
        const budget = { ...GC_BUDGETS.paid, statements: 1000 };
        const r = await runSquash({ sql, siteId: w.siteId, now: new Date(w.now), budget });
        expect(r).toMatchObject({ folded: sessions * (SESSION - 1), more: false });
        expect(folds).toHaveLength(sessions);
        // Copies of one snapshot in sessions of one length: to the row the same.
        expect(new Set(folds).size).toBe(1);
        perSnapshot.push((counts.d1Read - started) / (sessions * SESSION));
      }
      const [short = 0, long = 0] = perSnapshot;
      expect(short).toBeGreaterThan(0);
      expect(long).toBeLessThan(short * 1.2);
    });
  });
});
