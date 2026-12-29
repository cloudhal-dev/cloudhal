/**
 * The bucket step moves its watermark on the manifests of its own window (#968): when those are
 * enough, when the step reads every manifest after all, and D1's rows for a daily pass. That the
 * watermark never passes a record nothing reaches is the model's (`gc-body-model.test.ts`).
 */
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meteredD1, zeroCounts } from "../bench/site-history/meter.ts";
import { backfillBucketBlobs } from "../src/bucket-blobs-backfill.ts";
import { parseGcModes } from "../src/gc/mode.ts";
import { emptyStep, GC_BUDGETS, GC_GRACE_MS } from "../src/gc/state.ts";
import { runGc } from "../src/gc/sweep.ts";
import { backfillSnapshotTrees } from "../src/snapshot-backfill.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import { DAY, MINUTE, SquashWorld } from "../src/testing-squash-kit.ts";
import { racingDriver } from "../src/testing-taxonomy.ts";
import { noHour, rewriting } from "./gc-model/mutations.ts";
import { asUntreedRows } from "./legacy-rows.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const HOUR = 60 * MINUTE;
const iso = (ms: number) => new Date(ms).toISOString();
const ofWindow = (q: string) =>
  q.startsWith("WITH ") && q.includes("UPDATE gc_state SET buckets_checked = ?");
const ofAll = (q: string) => q.endsWith("SELECT hash FROM live");

/** `sql`, with the text of every statement in `seen`. */
const recording = (sql: SqlDriver, seen: string[]): SqlDriver =>
  rewriting(sql, (q) => {
    seen.push(q);
    return q;
  });

/** One run of the bucket step alone: how often it read its window's manifests, and all of them. */
async function pass(w: SquashWorld, o: { over?: SqlDriver; mode?: "on" | "report" } = {}) {
  const seen: string[] = [];
  const r = await runGc({
    sql: recording(o.over ?? w.ctx.sql(), seen),
    blobs: w.ctx.blobs(),
    modes: parseGcModes(`off,buckets:${o.mode ?? "on"}`),
    budget: GC_BUDGETS.paid,
    siteId: w.siteId,
    now: new Date(w.now),
  });
  const reads = { window: seen.filter(ofWindow).length, all: seen.filter(ofAll).length };
  return { r, reads, step: r.report?.steps.buckets };
}

const WINDOW_ONLY = { window: 1, all: 0 };
const BOTH = { window: 1, all: 1 };
const ALL_ONLY = { window: 0, all: 1 };

const watermark = async (w: SquashWorld) =>
  (
    await w.ctx
      .sql()
      .get<{ at: string | null }>("SELECT buckets_checked AS at FROM gc_state WHERE site_id = ?", [
        w.siteId,
      ])
  )?.at;
const graceLine = (w: SquashWorld) => iso(w.now - GC_GRACE_MS);
const record = (w: SquashWorld, hash: string, at: number, body = '{"refs":[],"v":1}') =>
  w.ctx
    .sql()
    .run(
      "INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs) VALUES (?, ?, ?, 0, 0, ?, 1)",
      [w.siteId, hash, body, iso(at)],
    );
const restamp = (w: SquashWorld, from: number, to: number) =>
  w.ctx
    .sql()
    .run("UPDATE snapshot_buckets SET created_at = ? WHERE site_id = ? AND created_at = ?", [
      iso(to),
      w.siteId,
      iso(from),
    ]);

function windowSuite(label: string, backend: StoreFactory): void {
  describe(`#968 the bucket step's window: ${label}`, () => {
    let ctx: { sql: () => SqlDriver; blobs: () => MemoryBlobStore };
    beforeAll(async () => {
      const { sql, blobs } = await backend.create();
      ctx = { sql: () => sql, blobs: () => blobs as MemoryBlobStore };
      await new SiteGraphStore({ sql, blobs }).init();
    });
    afterAll(() => backend.dispose?.());

    /** A site after its first pass, whose watermark is a day behind its clock. */
    const verified = async (slug: string, after?: string) => {
      const w = await SquashWorld.make(ctx, slug, after);
      await w.edits("One", "Two", "Three");
      w.now += 2 * DAY;
      const first = await pass(w);
      expect(first.reads).toEqual(ALL_ONLY); // no watermark yet
      return w;
    };
    const whole = async (w: SquashWorld, id: string) => {
      const refs = await w.store.snapshotRefs.refs(id);
      expect(refs?.length).toBeGreaterThan(0);
    };

    it("a daily pass reads its own days' manifests alone, `on` and `report`", async () => {
      const w = await verified("daily");
      for (const mode of ["on", "report", "on"] as const) {
        const ids = await w.edits(`${mode} a`, `${mode} b`);
        w.now += DAY + HOUR;
        const r = await pass(w, { mode });
        expect(r.reads).toEqual(WINDOW_ONLY);
        expect(r.step).toEqual({ ...emptyStep(mode), done: true });
        expect(await watermark(w)).toBe(graceLine(w));
        for (const id of ids) await whole(w, id);
      }
    });

    it("the hour covers a snapshot stamped just before the window and its record just inside", async () => {
      const w = await verified("seam");
      await w.edit("Four");
      const at = w.now;
      w.now = at + DAY + 1000;
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY); // the watermark is a second after it
      await restamp(w, at, at + 2000);
      w.now += DAY;
      // Without the hour the same pass reads everything: that is what the mutant costs.
      const kept = await watermark(w);
      const mutated = await pass(w, { over: rewriting(ctx.sql(), noHour) });
      expect(mutated.reads).toEqual(BOTH);
      expect(mutated.step).toMatchObject({ deleted: 0 });
      await ctx
        .sql()
        .run("UPDATE gc_state SET buckets_checked = ? WHERE site_id = ?", [kept ?? "", w.siteId]);
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY);
    });

    it("a snapshot stamped further off proves nothing, and nothing is lost", async () => {
      const w = await verified("far");
      const { id } = await w.edit("Four");
      const stamp = (ms: number) =>
        ctx.sql().run("UPDATE snapshots SET created_at = ? WHERE id = ?", [iso(ms), id]);
      await stamp(w.now - 2 * DAY);
      w.now += DAY + HOUR;
      const r = await pass(w);
      expect(r.reads).toEqual(BOTH);
      expect(r.step).toMatchObject({ examined: 0, deleted: 0 });
      expect(await watermark(w)).toBe(graceLine(w));
      await whole(w, id);
      // On the other side too: half an hour past the grace line is near enough, two are not.
      for (const [past, reads] of [
        [HOUR / 2, WINDOW_ONLY],
        [2 * HOUR, BOTH],
      ] as const) {
        const next = await w.edit(`Past ${past}`);
        const at = w.now;
        w.now += DAY + 1000;
        await ctx
          .sql()
          .run("UPDATE snapshots SET created_at = ? WHERE id = ?", [iso(at + past), next.id]);
        expect((await pass(w)).reads).toEqual(reads);
        w.now += 3 * HOUR;
      }
    });

    it("a record nothing reaches leads to the full read, which takes it", async () => {
      const w = await verified("orphan");
      await w.edit("Four");
      await record(w, "a".repeat(64), w.now + 1);
      w.now += DAY + HOUR;
      const r = await pass(w);
      expect(r.reads).toEqual(BOTH);
      expect(r.step).toMatchObject({ examined: 1, deleted: 1 });
      await w.edit("Five");
      w.now += DAY + HOUR;
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY);
    });

    it("follows a sub-manifest to the buckets it lists", async () => {
      const w = await verified("split");
      const { id } = await w.edit("Four");
      const [sub, leaf] = ["b".repeat(64), "c".repeat(64)];
      await record(w, leaf, w.now);
      await record(w, sub, w.now, JSON.stringify({ buckets: [["aa01", leaf, 0, 0, 1]], v: 1 }));
      await ctx
        .sql()
        .run(
          "UPDATE snapshots SET tree = json_insert(tree, '$.buckets[#]', json(?)) WHERE id = ?",
          [JSON.stringify(["zz", sub, 0, 0, 2]), id],
        );
      w.now += DAY + HOUR;
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY);
    });

    it("a fold in the window: its marks are settled by a full read", async () => {
      const w = await verified("fold", "P1D");
      const ids = await w.edits("Four", "Five", "Six");
      w.now += DAY + HOUR;
      expect((await w.squash()).folded).toBeGreaterThan(0);
      const r = await pass(w);
      expect(r.reads).toEqual(BOTH); // the statement stops at the marks
      expect(r.step?.deleted).toBeGreaterThan(0);
      const left = await ctx
        .sql()
        .get<{ n: number }>("SELECT count(*) AS n FROM gc_objects WHERE site_id = ?", [w.siteId]);
      expect(left?.n).toBe(0);
      await whole(w, ids[2] as string);
      await w.edit("Seven");
      w.now += DAY + HOUR;
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY);
    });

    it("an import in the window: records of today under old snapshots", async () => {
      const w = await verified("import");
      const ids = await w.edits("Four", "Five");
      const bundle = await exportSite({ sql: ctx.sql(), blobs: ctx.blobs() }, w.siteId);
      w.now = Date.now(); // an import stamps its records with the machine's clock
      expect((await pass(w)).reads).toEqual(ALL_ONLY); // months behind
      for (const id of ids) await ctx.sql().run("DELETE FROM snapshots WHERE id = ?", [id]);
      await importSite({ sql: ctx.sql(), blobs: ctx.blobs() }, bundle, { mode: "replace" });
      await w.released();
      w.now = Date.now() + DAY + HOUR;
      const r = await pass(w);
      expect(r.reads).toEqual(BOTH);
      expect(r.step).toMatchObject({ examined: 0, deleted: 0 });
      for (const id of ids) await whole(w, id);
    });

    it("a tree backfill in the window: its records are as old as their snapshots", async () => {
      const w = await verified("backfill");
      const before = w.now;
      const ids = await w.edits("Four", "Five");
      await asUntreedRows(w.store, ctx.sql(), ids);
      await ctx
        .sql()
        .run("DELETE FROM snapshot_buckets WHERE site_id = ? AND created_at > ?", [
          w.siteId,
          iso(before),
        ]);
      w.now += DAY + HOUR;
      expect((await pass(w)).r.report?.skipped).toBe("legacy_snapshots");
      await backfillSnapshotTrees(ctx.sql(), ctx.blobs());
      await backfillBucketBlobs(ctx.sql(), ctx.blobs());
      const r = await pass(w);
      expect(r.reads).toEqual(WINDOW_ONLY);
      expect(await watermark(w)).toBe(graceLine(w));
      for (const id of ids) await whole(w, id);
    });

    it("is not tried with a watermark over a week behind, nor for a pass that was stopped", async () => {
      const w = await verified("late");
      await w.edit("Four");
      w.now = Date.parse((await watermark(w)) as string) + 8 * DAY + 1;
      expect((await pass(w)).reads).toEqual(ALL_ONLY);
      await w.edit("Five");
      w.now = Date.parse((await watermark(w)) as string) + 8 * DAY;
      expect((await pass(w)).reads).toEqual(WINDOW_ONLY);
      await w.edit("Six");
      w.now += DAY + HOUR;
      await ctx
        .sql()
        .run("UPDATE gc_state SET phase = 'buckets', cursor = ?, report = ? WHERE site_id = ?", [
          `${await watermark(w)}\t`,
          JSON.stringify({ started: "t", modes: "m", steps: { buckets: emptyStep("on") } }),
          w.siteId,
        ]);
      expect((await pass(w)).reads).toEqual(ALL_ONLY);
      expect(await watermark(w)).toBe(graceLine(w));
    });

    it("moves nothing once its lease is gone", async () => {
      const w = await verified("lease");
      await w.edit("Four");
      const before = await watermark(w);
      w.now += DAY + HOUR;
      const taken = racingDriver(
        ctx.sql(),
        async () => {
          await ctx
            .sql()
            .run("UPDATE gc_state SET lease_token = 'squash_other' WHERE site_id = ?", [w.siteId]);
        },
        ofWindow,
      );
      expect((await pass(w, { over: taken })).step).toMatchObject({ deleted: 0 });
      expect(await watermark(w)).toBe(before);
    });
  });
}

windowSuite(SQLITE_LABEL, sqliteBackend());
onMiniflare(D1_LABEL, () => windowSuite(D1_LABEL, d1Backend()));

onMiniflare("the rows of a daily pass (#968)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  afterAll(() => d1?.dispose());

  /** Snapshots a day, each with a record of its own. */
  const A_DAY = 24;

  it("a longer history costs a daily pass a few rows a snapshot, not its manifests", {
    timeout: 60_000,
  }, async () => {
    d1 = await createMiniflareD1();
    const plain = new D1Driver(d1.db);
    const blobs = new MemoryBlobStore();
    await new SiteGraphStore({ sql: plain, blobs }).init();
    const counts = zeroCounts();
    const metered = new D1Driver(meteredD1(d1.db, counts));
    const rows: Record<"daily" | "marked" | "full", number>[] = [];
    for (const days of [5, 25]) {
      const w = await SquashWorld.make({ sql: () => plain, blobs: () => blobs }, `days${days}`);
      const { id } = await w.edit("First");
      const copies = Array.from({ length: days * A_DAY }, (_, i) => [
        `snap_days${days}x${i}`,
        iso(w.now + (i + 1) * HOUR),
        `${days}x${i}x`.padEnd(64, "0"),
      ]);
      const json = JSON.stringify(copies);
      await plain.run(
        `INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs)
SELECT ?, json_extract(value, '$[2]'), '{"refs":[],"v":1}', 0, 0, json_extract(value, '$[1]'), 1 FROM json_each(?)`,
        [w.siteId, json],
      );
      await plain.run(
        `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes, published)
SELECT json_extract(c.value, '$[0]'), s.site_id, s.id, s.site_rev, s.body, json_extract(c.value, '$[1]'), s.root,
  json_insert(s.tree, '$.buckets[#]', json_array('zz', json_extract(c.value, '$[2]'), 0, 0, 1)), s.node_count, s.body_bytes, 0
FROM snapshots s, json_each(?) c WHERE s.id = ?`,
        [json, id],
      );
      w.now += days * DAY;
      const cost = async (reads: object) => {
        const before = counts.d1Read;
        const r = await pass(w, { over: metered });
        expect(r.reads).toEqual(reads);
        expect(r.step).toMatchObject({ deleted: 0, done: true });
        return counts.d1Read - before;
      };
      const full = await cost(ALL_ONLY);
      w.now += DAY;
      const daily = await cost(WINDOW_ONLY);
      await plain.run("UPDATE gc_state SET buckets_checked = ? WHERE site_id = ?", [
        iso(w.now - 2 * DAY),
        w.siteId,
      ]);
      await plain.run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at) VALUES (?, 'bucket', ?, 'marked', 't')",
        [w.siteId, copies[0]?.[2] ?? ""],
      );
      rows.push({ daily, full, marked: await cost(BOTH) });
    }
    if (process.env.CLOUDHAL_GC_ROWS) process.stdout.write(`${JSON.stringify(rows)}\n`);
    const [short, long] = rows as [(typeof rows)[0], (typeof rows)[0]];
    const more = 20 * A_DAY;
    expect((long.full - short.full) / more).toBeGreaterThan(20); // every manifest, twice
    expect((long.daily - short.daily) / more).toBeLessThan(5); // its record, by the two checks
    // With a mark standing the statement stops before the window's manifests: next to no rows.
    expect((long.marked - long.full) / (25 * A_DAY)).toBeLessThan(5);
  });
});
