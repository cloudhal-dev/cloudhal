/**
 * RFC-0059 phase 1b-2 (#684): the admin Worker's `snapshots.trees` system job on D1. It stays
 * within its declared cost every run, converts the newest rows first, logs while it works, and
 * then costs one read a run.
 */
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { createMiniflareD1 } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { everyFiveMinutesAtOne, snapshotTreesJob } from "../src/snapshot-trees-job.ts";

let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
afterAll(async () => {
  await d1?.dispose();
});

const agent = { kind: "agent" as const, id: "agt_treesjob001", name: "job" };

/** `sql`, counting statements as the tick's meter does (a batch counts each of its statements). */
function counting(sql: SqlDriver) {
  const c = { n: 0, sql: undefined as unknown as SqlDriver };
  const note = (k: number) => {
    c.n += k;
  };
  c.sql = {
    ...sql,
    name: `${sql.name}+count`,
    get: async (q, p) => {
      note(1);
      return sql.get(q, p);
    },
    all: async (q, p) => {
      note(1);
      return sql.all(q, p);
    },
    run: async (q, p) => {
      note(1);
      return sql.run(q, p);
    },
    batch: async (st) => {
      note(st.length);
      return sql.batch(st);
    },
  };
  return c;
}

describe("snapshots.trees", () => {
  it("runs a minute past each five-minute mark", () => {
    expect(everyFiveMinutesAtOne(new Date("2026-12-11T10:00:30Z")).toISOString()).toBe(
      "2026-12-11T10:01:00.000Z",
    );
    expect(everyFiveMinutesAtOne(new Date("2026-12-11T10:01:00Z")).toISOString()).toBe(
      "2026-12-11T10:06:00.000Z",
    );
  });

  it("gives every row a tree within its declared cost, newest first, then stays quiet", async () => {
    d1 = await createMiniflareD1();
    const sql = new D1Driver(d1.db);
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Job", slug: "job" });
    for (let i = 0; i < 6; i++)
      await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    // As if written before trees: each v1 body back (rows with a tree store the header, #685).
    for (const snap of await store.listSnapshots(site.id, 50))
      await sql.run(
        "UPDATE snapshots SET body = ?, root = NULL, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
        [JSON.stringify(snap), snap.id],
      );
    await sql.run("DELETE FROM snapshot_buckets");
    const newest = await sql.get<{ id: string }>(
      "SELECT id FROM snapshots ORDER BY created_at DESC, rowid DESC LIMIT 1",
    );
    const lines: string[] = [];
    const counted = counting(sql);
    const job = snapshotTreesJob(counted.sql, () => blobs, {
      paid: false,
      log: (l) => lines.push(l),
    });
    expect(job.name).toBe("snapshots.trees");
    counted.n = 0;
    await job.run({ now: new Date(), trigger: "cron" });
    expect(counted.n).toBeLessThanOrEqual(job.cost);
    expect(await store.snapshotRefs.treeRefs(newest?.id as string)).not.toBe("legacy");
    for (let run = 0; run < 20; run++) {
      const left = await sql.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM snapshots WHERE root IS NULL",
      );
      if (left?.n === 0) break;
      counted.n = 0;
      await job.run({ now: new Date(), trigger: "cron" });
      expect(counted.n).toBeLessThanOrEqual(job.cost);
    }
    expect(
      await sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM snapshots WHERE root IS NULL"),
    ).toEqual({ n: 0 });
    // #685: converted rows keep their header only.
    expect(
      await sql.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM snapshots WHERE json_type(body, '$.nodes') IS NOT NULL",
      ),
    ).toEqual({ n: 0 });
    expect(lines[0]).toMatch(/^snapshot trees: \d+ row\(s\) given a tree/);
    const n = lines.length;
    counted.n = 0;
    await job.run({ now: new Date(), trigger: "cron" });
    expect(counted.n).toBe(1);
    expect(lines).toHaveLength(n);
  });
});
