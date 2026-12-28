/**
 * #904: a bucket step with nothing to check reads no manifest. What it reads is counted in the
 * statements that reach the driver, never in time. Called by `describeSiteGraphStore`
 * (better-sqlite3, D1, Durable Object SQLite).
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { parseGcModes } from "./gc/mode.ts";
import { emptyStep, GC_BUDGETS, GC_GRACE_MS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { agedBlobs } from "./testing-gc.ts";
import { DAY, person, SquashWorld } from "./testing-squash-kit.ts";
import { racingDriver, type SuiteContext } from "./testing-taxonomy.ts";

/** `sql`, with the text of every statement in `seen`. */
function recording(sql: SqlDriver, seen: string[]): SqlDriver {
  return {
    name: sql.name,
    get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) => {
      seen.push(q);
      return sql.get<T>(q, p);
    },
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) => {
      seen.push(q);
      return sql.all<T>(q, p);
    },
    run: (q: string, p?: readonly SqlValue[]) => {
      seen.push(q);
      return sql.run(q, p);
    },
    batch: (s: readonly SqlStatement[]) => {
      seen.push(...s.map((x) => x.sql));
      return sql.batch(s);
    },
    exec: (q: string) => sql.exec(q),
    close: async () => {},
  };
}

/** The statements that open snapshots' manifests: the live set, and its delta at the close. */
const manifestReads = (seen: readonly string[]) =>
  seen.filter((q) => q.includes("json_each(s.tree")).length;

/** The site picked, the lease (2), the skip check, the leftovers; at the end quarantine, finish. */
const AROUND_THE_STEP = 7;

export function gcIdleSuite(ctx: SuiteContext): void {
  describe("#904 the bucket step of an idle site", () => {
    const sql = () => ctx.sql();
    /** One run of the bucket step alone, and what it asked the database. */
    const run = async (w: SquashWorld, mode: "on" | "report" = "on", over = sql()) => {
      const seen: string[] = [];
      const r = await runGc({
        sql: recording(over, seen),
        blobs: agedBlobs(ctx.blobs()),
        modes: parseGcModes(`off,buckets:${mode}`),
        budget: GC_BUDGETS.paid,
        siteId: w.siteId,
        now: new Date(w.now),
      });
      return { r, step: r.report?.steps.buckets, seen, manifests: manifestReads(seen) };
    };
    const watermark = async (w: SquashWorld) =>
      (
        await sql().get<{ at: string | null }>(
          "SELECT buckets_checked AS at FROM gc_state WHERE site_id = ?",
          [w.siteId],
        )
      )?.at;
    const graceLine = (w: SquashWorld) => new Date(w.now - GC_GRACE_MS).toISOString();
    const count = async (table: "gc_objects" | "snapshot_buckets", w: SquashWorld) =>
      (
        await sql().get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE site_id = ?`, [
          w.siteId,
        ])
      )?.n;
    const orphan = (w: SquashWorld, hash: string, at: number) =>
      sql().run(
        'INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs) VALUES (?, ?, \'{"refs":[],"v":1}\', 0, 0, ?, 1)',
        [w.siteId, hash.repeat(64), new Date(at).toISOString()],
      );
    /** A site whose records a first pass has all found live. */
    const verified = async (slug: string) => {
      const w = await SquashWorld.make(ctx, slug);
      const ids = await w.edits("One", "Two", "Three");
      w.now += 2 * DAY;
      const first = await run(w);
      expect(first.manifests).toBeGreaterThan(0);
      expect(first.step).toMatchObject({ deleted: 0, done: true });
      return { w, ids };
    };

    it("reads no manifest, takes one statement, and moves the watermark", async () => {
      const { w } = await verified("idle");
      for (const mode of ["on", "report"] as const) {
        w.now += DAY;
        const idle = await run(w, mode);
        expect(idle.manifests).toBe(0);
        expect(idle.r.statements).toBe(AROUND_THE_STEP + 1);
        expect(idle.step).toEqual({ ...emptyStep(mode), done: true });
        expect(idle.r.more).toBe(false);
        expect(await watermark(w)).toBe(graceLine(w));
      }
    });

    it("reads them for records written since, the grace line and the watermark counted as before", async () => {
      const { w, ids } = await verified("written");
      await w.snapshot({ reason: "manual", actor: person }); // nothing changed: no record
      await w.edit("Four");
      const young = await run(w);
      expect(young.manifests).toBe(0); // inside the grace
      w.now += 2 * DAY;
      const r = await run(w);
      expect(r.manifests).toBeGreaterThan(0);
      expect(r.step).toMatchObject({ candidates: 0, deleted: 0 });
      // A record exactly at the watermark is not checked yet; one exactly at the grace line waits.
      const checked = w.now - GC_GRACE_MS;
      await orphan(w, "a", checked);
      w.now += DAY;
      await orphan(w, "b", w.now - GC_GRACE_MS);
      const edge = await run(w);
      expect(edge.manifests).toBeGreaterThan(0);
      expect(edge.step).toMatchObject({ deleted: 1 });
      w.now += DAY;
      expect((await run(w)).step).toMatchObject({ deleted: 1 });
      expect(await w.store.snapshotRefs.refs(ids[0] as string)).toBeDefined();
    });

    it("reads them for the marks a squash left below the watermark, and settles them", async () => {
      const { w, ids } = await verified("squashed");
      const before = (await count("snapshot_buckets", w)) ?? 0;
      w.now += 31 * DAY;
      expect((await run(w)).manifests).toBe(0);
      expect((await w.squash()).folded).toBe(2);
      expect(await count("gc_objects", w)).toBeGreaterThan(0);
      w.now += DAY;
      const r = await run(w);
      expect(r.manifests).toBeGreaterThan(0);
      expect(r.step?.kept).toBeGreaterThan(0);
      expect(r.step?.deleted).toBeGreaterThan(0);
      expect(await count("gc_objects", w)).toBe(0);
      expect(await count("snapshot_buckets", w)).toBe(before - (r.step?.deleted ?? 0));
      for (const ref of (await w.store.snapshotRefs.refs(ids[2] as string)) ?? [])
        await w.store.readSnapshotNode(ref, w.siteId);
      w.now += DAY;
      expect((await run(w)).manifests).toBe(0); // settled: idle again
    });

    it("reads them while a `report` pass's marks stand, and for a pass stopped inside a window", async () => {
      const { w } = await verified("standing");
      await orphan(w, "c", w.now - GC_GRACE_MS + 1);
      w.now += DAY;
      expect((await run(w, "report")).step).toMatchObject({ examined: 1, candidates: 1 });
      const again = await run(w, "report");
      expect(again.manifests).toBeGreaterThan(0);
      expect(again.step).toMatchObject({ examined: 0, candidates: 1, deleted: 0 });
      expect((await run(w)).step).toMatchObject({ deleted: 1 });
      // The cursor is past the only record of the window: the pass still goes on as it began.
      const at = w.now - GC_GRACE_MS + 1;
      await orphan(w, "d", at);
      w.now += DAY;
      await sql().run(
        "UPDATE gc_state SET phase = 'buckets', cursor = ?, report = ? WHERE site_id = ?",
        [
          `${new Date(at + 1).toISOString()}\t${"d".repeat(64)}`,
          JSON.stringify({ started: "t", modes: "m", steps: { buckets: emptyStep("on") } }),
          w.siteId,
        ],
      );
      const resumed = await run(w);
      expect(resumed.manifests).toBeGreaterThan(0);
      expect(resumed.step).toMatchObject({ examined: 0, deleted: 0, done: true });
    });

    it("moves nothing once its lease is gone", async () => {
      const { w } = await verified("lease");
      const before = await watermark(w);
      w.now += DAY;
      const taken = racingDriver(
        sql(),
        async () => {
          await sql().run("UPDATE gc_state SET lease_token = 'squash_other' WHERE site_id = ?", [
            w.siteId,
          ]);
        },
        (q) => q.includes("SET buckets_checked"),
      );
      expect((await run(w, "on", taken)).step).toMatchObject({ deleted: 0 });
      expect(await watermark(w)).toBe(before);
    });

    it("takes the watermark back with a clock that moved back, so records are checked again", async () => {
      const { w } = await verified("clock");
      w.now += 10 * DAY;
      expect((await run(w)).manifests).toBe(0);
      w.now -= 5 * DAY;
      expect((await run(w)).manifests).toBe(0);
      expect(await watermark(w)).toBe(graceLine(w));
      await orphan(w, "f", w.now);
      w.now += 2 * DAY;
      expect((await run(w)).step).toMatchObject({ examined: 1, deleted: 1 });
    });
  });
}
