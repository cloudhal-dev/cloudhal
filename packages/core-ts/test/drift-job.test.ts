/**
 * The `snapshots.check` job (RFC-0059, amendment A6, #943): when it runs, what it logs, and that a
 * run never takes more statements than the plan's tick has for it, nor more rows than a day's
 * check of a site may read.
 */
import type { Actor } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { meteredD1, zeroCounts } from "../bench/site-history/meter.ts";
import { driftJob, hourlyAtFiftyThree } from "../src/drift/job.ts";
import { DRIFT_BUDGETS } from "../src/drift/run.ts";
import { GC_BUDGETS, GcMeter } from "../src/gc/state.ts";
import { graphBatch } from "../src/node-marks.ts";
import { insertNodeStatement } from "../src/node-sql.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";

const person: Actor = { kind: "human", id: "user_driftjob001", name: "Owner" };
const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
const DAY = 24 * 3_600_000;

/** A site of `nodes` nodes, all of them in its newest snapshot. */
async function siteOf(sql: SqlDriver, blobs: MemoryBlobStore, slug: string, nodes = 0) {
  const store = new SiteGraphStore({ sql, blobs, now: () => new Date(T0) });
  const site = await seedStarterSite(store, { name: slug, slug });
  const [like] = await store.listContentEntries(site.id);
  if (!like) throw new Error("the starter has an article");
  const { translation: _, ...first } = like;
  const at = new Date(T0).toISOString();
  const { length: seeded } = await store.currentNodeRefs(site.id);
  for (let i = seeded; i < nodes; i += 100)
    await graphBatch(
      sql,
      await Promise.all(
        Array.from({ length: Math.min(100, nodes - i) }, (_, k) =>
          insertNodeStatement(
            "contentEntry",
            { ...first, id: `ent_${slug}${String(i + k).padStart(8, "0")}`, slug: `e-${i + k}` },
            at,
          ),
        ),
      ),
      { actor: person, at },
    );
  await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [at]);
  await store.createSnapshot(site.id, { actor: person, reason: "manual" });
  return site.id;
}

describe("snapshots.check", () => {
  it("runs every hour at :53", () => {
    const at = (iso: string) => hourlyAtFiftyThree(new Date(iso)).toISOString();
    expect(at("2026-12-29T10:00:00.000Z")).toBe("2026-12-29T10:53:00.000Z");
    expect(at("2026-12-29T10:53:00.000Z")).toBe("2026-12-29T11:53:00.000Z");
  });

  it.each(["free", "paid"] as const)(
    "never takes more statements than it declares, repairs included: %s",
    { timeout: 60_000 },
    async (plan) => {
      const sql = await BetterSqlite3Driver.open(":memory:");
      const blobs = new MemoryBlobStore();
      await new SiteGraphStore({ sql, blobs }).init();
      const meter = new GcMeter(GC_BUDGETS.paid);
      const log: string[] = [];
      const job = driftJob({
        sql: meter.counted(sql),
        blobs: () => blobs,
        paid: plan === "paid",
        log: (l) => log.push(l),
      });
      expect(job.cost).toBe(DRIFT_BUDGETS[plan].statements);
      let now = T0;
      const run = async () => {
        const before = meter.statements;
        await job.run({ now: new Date(now) } as never);
        return meter.statements - before;
      };
      expect(await run()).toBe(1); // no site is due
      const sites: string[] = [];
      for (let i = 0; i < (plan === "free" ? 7 : 45); i++)
        sites.push(await siteOf(sql, blobs, `s${i}`));
      let most = 0;
      let runs = 0;
      const pass = async () => {
        runs = 0;
        do {
          const { length } = log;
          most = Math.max(most, await run());
          runs++;
          if (log.length === length) break;
        } while (log.at(-1)?.endsWith("(more next run)"));
      };
      await pass();
      expect(runs).toBeGreaterThan(1);
      expect(log.every((l) => /^snapshot check: \d+ site\(s\) compared \(more/.test(l))).toBe(true);
      expect(await run()).toBe(1); // each site once a day
      // Every site drifts, each with an edit nobody recorded, which the repair stores as well.
      log.length = 0;
      now += DAY;
      const store = new SiteGraphStore({ sql, blobs, now: () => new Date(now) });
      for (const id of sites) {
        const [article] = await store.listContentEntries(id);
        if (article) await store.updateContentEntry({ ...article, title: "Edited" });
        await sql.run(
          "DELETE FROM nodes WHERE id = (SELECT id FROM nodes WHERE site_id = ? AND kind = 'term' LIMIT 1)",
          [id],
        );
        await sql.run("UPDATE gc_state SET tree_checked = NULL WHERE site_id = ?", [id]);
      }
      await pass();
      const repaired = log.filter((l) => l.includes("had drifted: 1 term removed"));
      expect(repaired).toHaveLength(sites.length);
      expect(repaired.every((l) => /; repaired by snapshot snap_\w+$/.test(l))).toBe(true);
      expect(most).toBeLessThanOrEqual(job.cost);
      await sql.close();
    },
  );

  it("fails with the reason when a tree cannot be read, after the other sites", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    await new SiteGraphStore({ sql, blobs }).init();
    const [bad, good] = [await siteOf(sql, blobs, "bad"), await siteOf(sql, blobs, "good")];
    await sql.run("DELETE FROM snapshot_buckets WHERE site_id = ?", [bad]);
    await sql.run("DELETE FROM nodes WHERE site_id = ? AND kind = 'term'", [good]);
    const log: string[] = [];
    const job = driftJob({ sql, blobs: () => blobs, paid: false, log: (l) => log.push(l) });
    const why = new RegExp(
      `^snapshot check ${bad}: .* lacks \\d+ record\\(s\\) and cannot be read$`,
    );
    await expect(job.run({ now: new Date(T0) } as never)).rejects.toThrow(why);
    expect(log.some((l) => why.test(l))).toBe(true);
    expect(
      log.some((l) => l.startsWith(`snapshot check ${good}: `) && l.includes("repaired")),
    ).toBe(true);
    await sql.close();
  });
});

onMiniflare("the rows snapshots.check reads (#943)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  afterAll(() => d1?.dispose());

  it("reads three to four rows a node on D1, and next to none for a site that is not due", {
    timeout: 120_000,
  }, async () => {
    d1 = await createMiniflareD1();
    const counts = zeroCounts();
    const plain = new D1Driver(d1.db);
    const sql = new D1Driver(meteredD1(d1.db, counts));
    const blobs = new MemoryBlobStore();
    await new SiteGraphStore({ sql: plain, blobs }).init();
    const job = driftJob({ sql, blobs: () => blobs, paid: false, log: () => {} });
    const table: Record<string, number>[] = [];
    for (const nodes of [100, 1000, 5000]) {
      await plain.run("DELETE FROM nodes");
      await plain.run("DELETE FROM snapshots");
      const id = await siteOf(plain, blobs, `n${nodes}`, nodes);
      const cost = async (now: number) => {
        Object.assign(counts, zeroCounts());
        await job.run({ now: new Date(now) } as never);
        return { read: counts.d1Read, written: counts.d1Written, statements: counts.d1Statements };
      };
      const check = await cost(T0);
      const idle = await cost(T0 + 1000);
      await plain.run(
        "DELETE FROM nodes WHERE id = (SELECT max(id) FROM nodes WHERE site_id = ?)",
        [id],
      );
      const drift = await cost(T0 + DAY);
      table.push({
        nodes,
        "check: read": check.read,
        "check: written": check.written,
        "check: statements": check.statements,
        "not due: read": idle.read,
        "drift and repair: read": drift.read,
        "drift and repair: written": drift.written,
        "drift and repair: statements": drift.statements,
      });
      expect(check.read).toBeLessThanOrEqual(3.2 * nodes + 2500);
      expect(check.written).toBeLessThanOrEqual(3);
      expect(idle.read).toBeLessThanOrEqual(10);
      expect(drift.statements).toBeLessThanOrEqual(job.cost);
    }
    if (process.env.CLOUDHAL_DRIFT_ROWS)
      process.stdout.write(`${JSON.stringify(table, null, 1)}\n`);
    // A day's check of 5,000 nodes against the 5 million rows a day of D1 Free.
    expect((table.at(-1)?.["check: read"] ?? 0) / 5_000_000).toBeLessThan(0.005);
  });
});
