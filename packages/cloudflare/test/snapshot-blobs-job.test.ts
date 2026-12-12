/**
 * RFC-0059 §4.2 (3a-A, #763): the admin Worker's `snapshots.blobs` system job. It stays within its
 * declared cost every run, records every tree record's `bucket_blobs`, logs while it works, and
 * then costs one read a run. On better-sqlite3: the backfill's D1 behaviour is core-ts' shared
 * suite's (`testing-bucket-blobs.ts`), and the job only adds its budget and its log line.
 */
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { makePng } from "@cloudhal/core-ts/media/fixtures";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { everyFiveMinutesAtFour, snapshotBlobsJob } from "../src/snapshot-blobs-job.ts";

const agent = { kind: "agent" as const, id: "agt_blobsjob001", name: "job" };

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

describe("snapshots.blobs", () => {
  it("runs four minutes past each five-minute mark", () => {
    expect(everyFiveMinutesAtFour(new Date("2026-12-12T10:00:30Z")).toISOString()).toBe(
      "2026-12-12T10:04:00.000Z",
    );
    expect(everyFiveMinutesAtFour(new Date("2026-12-12T10:04:00Z")).toISOString()).toBe(
      "2026-12-12T10:09:00.000Z",
    );
  });

  it("records every tree record within its declared cost, then stays quiet", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Job", slug: "job" });
    for (let i = 0; i < 3; i++) {
      await store.ingestAsset({
        siteId: site.id,
        bytes: makePng({ width: 4 + i, height: 4 + i }),
        uploadedBy: agent,
        source: { kind: "upload" },
      });
      await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    }
    const expected = await sql.all("SELECT * FROM bucket_blobs ORDER BY bucket_hash, asset_id");
    expect(expected.length).toBeGreaterThanOrEqual(3);
    await sql.run("DELETE FROM bucket_blobs");
    await sql.run("UPDATE snapshot_buckets SET blobs = NULL");
    const lines: string[] = [];
    const counted = counting(sql);
    const job = snapshotBlobsJob(counted.sql, () => blobs, {
      paid: false,
      log: (l) => lines.push(l),
    });
    expect(job.name).toBe("snapshots.blobs");
    for (let run = 0; run < 20; run++) {
      const left = await sql.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM snapshot_buckets WHERE blobs IS NULL",
      );
      if (left?.n === 0) break;
      counted.n = 0;
      await job.run({ now: new Date(), trigger: "cron" });
      expect(counted.n).toBeLessThanOrEqual(job.cost);
    }
    expect(
      await sql.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM snapshot_buckets WHERE blobs IS NULL",
      ),
    ).toEqual({ n: 0 });
    expect(await sql.all("SELECT * FROM bucket_blobs ORDER BY bucket_hash, asset_id")).toEqual(
      expected,
    );
    expect(lines[0]).toMatch(/^snapshot blobs: \d+ of \d+ record\(s\) recorded/);
    const n = lines.length;
    counted.n = 0;
    await job.run({ now: new Date(), trigger: "cron" });
    expect(counted.n).toBe(1);
    expect(lines).toHaveLength(n);
    await sql.close();
  });
});
