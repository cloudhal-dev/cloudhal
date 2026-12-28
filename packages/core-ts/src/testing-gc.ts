/**
 * RFC-0059 3a-C (#767): the site-local retention sweep. The pass's order and report, the lease,
 * budgets and resume, the skips, round robin, each phase's live set in `on` and `report` mode,
 * the bucket watermark and the record upsert. The writer guard and both race orders are in
 * `testing-gc-race.ts`. Called by `describeSiteGraphStore`, so it runs on better-sqlite3 and
 * Miniflare D1 with memory blobs, and on Durable Object SQLite with SQL blobs.
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { BUNDLE_PREFIX } from "./bundles.ts";
import { describeGcReport } from "./gc/job.ts";
import { describeGcModes, GC_DEFAULT_MODES, type GcModes, parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS, GC_GRACE_MS, GC_STEPS, type GcBudget } from "./gc/state.ts";
import { type GcRunResult, runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { PACK_PREFIX } from "./packs.ts";
import { INDEX_PREFIX } from "./packs-index.ts";
import { seedStarterSite } from "./seed.ts";
import { bucketStatements } from "./snapshot-tree-sql.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const hex = (c: string) => c.repeat(64);
const bytes = (s: string) => new TextEncoder().encode(s);
const later = (ms: number) => new Date(Date.now() + ms);

/**
 * `blobs` as the sweep sees it: the keys in `at` are dated as it says, and an object without
 * `uploaded` (SQL blobs keep no write time) to the epoch, so every driver exercises every step.
 */
export function agedBlobs(blobs: BlobStore, at: ReadonlyMap<string, Date> = new Map()): BlobStore {
  return new Proxy(blobs, {
    get(target, prop) {
      if (prop === "listPage" && target.listPage) {
        const list = target.listPage.bind(target);
        return async (prefix: string, o?: Parameters<NonNullable<BlobStore["listPage"]>>[1]) => {
          const page = await list(prefix, o);
          return {
            ...page,
            objects: page.objects.map((x) => ({
              ...x,
              uploaded: at.get(x.key) ?? x.uploaded ?? new Date(0),
            })),
          };
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function gcSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-C retention sweep", () => {
    const sql = () => ctx.sql();
    const setup = (slug = "gc"): Promise<Site> =>
      seedStarterSite(ctx.store(), { name: "Sweep", slug });
    const has = async (key: string) => ((await ctx.blobs().head(key)) ?? null) !== null;
    const run = (o: {
      siteId?: string;
      modes: GcModes | string;
      now: Date;
      budget?: GcBudget;
      blobs?: BlobStore;
    }): Promise<GcRunResult> =>
      runGc({
        sql: sql(),
        blobs: o.blobs ?? agedBlobs(ctx.blobs()),
        modes: typeof o.modes === "string" ? parseGcModes(o.modes) : o.modes,
        budget: o.budget ?? GC_BUDGETS.paid,
        now: o.now,
        ...(o.siteId ? { siteId: o.siteId } : {}),
      });
    const marks = (siteId: string) =>
      sql().all<{ kind: string; key: string; state: string; deleted_at: string | null }>(
        "SELECT kind, key, state, deleted_at FROM gc_objects WHERE site_id = ? ORDER BY key",
        [siteId],
      );
    const snapshotNow = (siteId: string) =>
      ctx.store().createSnapshot(siteId, { actor: person, reason: "manual" });

    it("a pass runs the steps in order, reports each, and finishes", async () => {
      const site = await setup();
      await snapshotNow(site.id);
      const r = await run({ siteId: site.id, modes: GC_DEFAULT_MODES, now: later(25 * HOUR) });
      expect(r.siteId).toBe(site.id);
      expect(r.more).toBe(false);
      expect(r.report?.modes).toBe(describeGcModes(GC_DEFAULT_MODES));
      expect(Object.keys(r.report?.steps ?? {})).toEqual([...GC_STEPS]);
      for (const step of GC_STEPS) expect(r.report?.steps[step]?.done).toBe(true);
      expect(r.report?.steps.bodies?.mode).toBe("report");
      expect(r.report?.steps.packs?.mode).toBe("on");
      expect(r.report?.finished).toBeDefined();
      const state = await sql().get<{ phase: string | null; swept_at: string | null }>(
        "SELECT phase, swept_at, lease_token FROM gc_state WHERE site_id = ?",
        [site.id],
      );
      expect(state).toMatchObject({ phase: null, lease_token: null });
      expect(state?.swept_at).toBeTruthy();
      expect(
        describeGcReport(site.id, r.report ?? { started: "", modes: "", steps: {} }, false),
      ).toContain("bodies report: ");
    });

    it("bodies: an unreachable site-keyed body older than the grace goes; live, young and foreign keys stay", async () => {
      const site = await setup();
      await snapshotNow(site.id);
      const live = await sql().get<{ hash: string }>(
        "SELECT hash FROM nodes WHERE site_id = ? AND kind = 'page' LIMIT 1",
        [site.id],
      );
      const dead = nodeBodyKey(site.id, hex("a"));
      const young = nodeBodyKey(site.id, hex("b"));
      const kept = nodeBodyKey(site.id, live?.hash ?? "");
      const odd = `nodes/${site.id}/notahash.json`;
      for (const key of [dead, young, kept, odd]) await ctx.blobs().put(key, bytes("{}"));
      const now = later(25 * HOUR + 60_000);
      const blobs = agedBlobs(ctx.blobs(), new Map([[young, new Date(now.getTime() - HOUR)]]));

      // report: marked and re-checked, nothing deleted
      const dry = await run({
        siteId: site.id,
        modes: "off,bodies:report",
        now: later(25 * HOUR),
        blobs,
      });
      expect(dry.report?.steps.bodies).toMatchObject({ candidates: 1, deleted: 0 });
      expect(await has(dead)).toBe(true);
      expect((await marks(site.id)).map((m) => [m.key, m.state])).toEqual([[dead, "marked"]]);

      // on: deleted; the row stays `deleting` for the quarantine
      const on = await run({ siteId: site.id, modes: "off,bodies:on", now, blobs });
      expect(on.report?.steps.bodies).toMatchObject({ candidates: 1, deleted: 1 });
      for (const [key, present] of [
        [dead, false],
        [young, true],
        [kept, true],
        [odd, true],
      ] as const)
        expect(await has(key)).toBe(present);
      const rows = await marks(site.id);
      expect(rows.map((m) => [m.key, m.state])).toEqual([[dead, "deleting"]]);
      // After the delete, so never before the run began (#876).
      expect((rows[0]?.deleted_at ?? "") >= now.toISOString()).toBe(true);

      // a pass after the quarantine drops the row
      await run({ siteId: site.id, modes: "off", now: new Date(now.getTime() + 16 * 60_000) });
      expect(await marks(site.id)).toEqual([]);
    });

    it("bundles: other snapshots' bundles go after 30 days; the published snapshot's stay", async () => {
      const store = ctx.store();
      const site = await setup();
      const s = await store.createSnapshot(site.id, { actor: person, reason: "publish" });
      await store.publish(site, s.id);
      const prefix = `${BUNDLE_PREFIX}${site.id}/`;
      const old = `${prefix}snap_aaaaaaaa/0.json`;
      const pub = `${prefix}${s.id}/0.json`;
      const odd = `${prefix}snap_aaaaaaaa/meta.txt`;
      for (const key of [old, pub, odd]) await ctx.blobs().put(key, bytes("{}"));
      const put = new Date();
      const blobs = agedBlobs(ctx.blobs(), new Map([old, pub, odd].map((k) => [k, put])));
      const modes = "off,bundles:on";
      const early = await run({ siteId: site.id, modes, now: later(29 * DAY), blobs });
      expect(early.report?.steps.bundles?.deleted).toBe(0);
      const r = await run({ siteId: site.id, modes, now: later(31 * DAY), blobs });
      expect(r.report?.steps.bundles?.deleted).toBe(1);
      expect([await has(old), await has(pub), await has(odd)]).toEqual([false, true, true]);
    });

    it("packs: packs no root names go, the roots' stay; past the roots budget the phase deletes nothing", async () => {
      const store = ctx.store();
      const site = await setup();
      const s = await store.createSnapshot(site.id, { actor: person, reason: "publish" });
      await store.publish(site, s.id);
      await store.writeSnapshotBundle(s);
      const listed = await ctx.blobs().listPage?.(`${PACK_PREFIX}${site.id}/`);
      const livePacks = (listed?.objects ?? []).map((o) => o.key);
      expect(livePacks.length).toBeGreaterThan(0);
      const orphan = `${PACK_PREFIX}${site.id}/${hex("e")}.json`;
      const orphanIndex = `${INDEX_PREFIX}${site.id}/${hex("d")}.json`;
      await ctx.blobs().put(orphan, bytes("{}"));
      await ctx.blobs().put(orphanIndex, bytes("{}"));

      const tight = { ...GC_BUDGETS.paid, roots: 0 };
      const over = await run({
        siteId: site.id,
        modes: "off,packs:on",
        now: later(25 * HOUR),
        budget: tight,
      });
      expect(over.report?.steps.packs).toMatchObject({ skipped: "roots_over_budget", deleted: 0 });
      expect(over.report?.steps.index).toMatchObject({ skipped: "roots_over_budget", deleted: 0 });
      expect(
        describeGcReport(site.id, over.report ?? { started: "", modes: "", steps: {} }, false),
      ).toContain("packs on skipped (roots_over_budget)");
      expect(await has(orphan)).toBe(true);

      const r = await run({ siteId: site.id, modes: "off,packs:on", now: later(25 * HOUR) });
      expect(r.report?.steps.packs?.deleted).toBe(1);
      expect(r.report?.steps.index?.deleted).toBe(1);
      expect([await has(orphan), await has(orphanIndex)]).toEqual([false, false]);
      for (const key of livePacks) expect(await has(key)).toBe(true);
    });

    it("buckets: an orphan record past the grace goes with its bucket_blobs rows; the watermark checks each record once", async () => {
      const site = await setup();
      await snapshotNow(site.id);
      const before = await sql().get<{ n: number }>(
        "SELECT count(*) AS n FROM snapshot_buckets WHERE site_id = ?",
        [site.id],
      );
      const orphan = async (hash: string, at: string) => {
        await sql().run(
          'INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs) VALUES (?, ?, \'{"refs":[],"v":1}\', 0, 0, ?, 1)',
          [site.id, hash, at],
        );
        await sql().run(
          "INSERT INTO bucket_blobs (site_id, bucket_hash, asset_id, sha256) VALUES (?, ?, 'asset_aaaaaaaa', ?)",
          [site.id, hash, hex("0")],
        );
      };
      await orphan(hex("f"), "2026-01-01T00:00:00.000Z");
      const now = later(25 * HOUR);
      const dry = await run({ siteId: site.id, modes: "off,buckets:report", now });
      expect(dry.report?.steps.buckets).toMatchObject({ candidates: 1, deleted: 0 });
      const r = await run({ siteId: site.id, modes: "off,buckets:on", now });
      expect(r.report?.steps.buckets).toMatchObject({ deleted: 1 });
      const after = await sql().get<{ n: number }>(
        "SELECT count(*) AS n FROM snapshot_buckets WHERE site_id = ?",
        [site.id],
      );
      expect(after?.n).toBe(before?.n);
      expect(
        await sql().get("SELECT 1 AS x FROM bucket_blobs WHERE site_id = ? AND bucket_hash = ?", [
          site.id,
          hex("f"),
        ]),
      ).toBeUndefined();
      const checked = await sql().get<{ buckets_checked: string }>(
        "SELECT buckets_checked FROM gc_state WHERE site_id = ?",
        [site.id],
      );
      expect(checked?.buckets_checked).toBe(new Date(now.getTime() - GC_GRACE_MS).toISOString());
      // Below the watermark nothing is read again: 3a never drops a tree, so a verified record
      // stays live (3b inserts dropped trees' buckets as `marked` instead, RFC-0059 §4 notes).
      await orphan(hex("c"), "2026-01-02T00:00:00.000Z");
      const again = await run({ siteId: site.id, modes: "off,buckets:on", now: later(26 * HOUR) });
      expect(again.report?.steps.buckets).toMatchObject({ examined: 0, deleted: 0 });
    });

    it("a record written again refreshes its created_at (the upsert)", async () => {
      const site = await setup();
      const write = { hash: hex("9"), body: '{"refs":[],"v":1}', refs: 0, bytes: 0 };
      const recorded = new Set([write.hash]);
      for (const at of ["2026-01-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"])
        await sql().batch(bucketStatements(site.id, { writes: [write], recorded }, at));
      const row = await sql().get<{ created_at: string }>(
        "SELECT created_at FROM snapshot_buckets WHERE site_id = ? AND hash = ?",
        [site.id, write.hash],
      );
      expect(row?.created_at).toBe("2026-12-01T00:00:00.000Z");
    });

    it("skips a site with a snapshot without a tree, or unrecorded bucket blobs", async () => {
      const site = await setup();
      const s = await snapshotNow(site.id);
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ?", [site.id]);
      const pending = await run({ siteId: site.id, modes: "on", now: later(25 * HOUR) });
      expect(pending.report?.skipped).toBe("bucket_blobs_pending");
      expect(pending.more).toBe(false);
      await sql().run("UPDATE snapshots SET root = NULL WHERE id = ?", [s.id]);
      const legacy = await run({ siteId: site.id, modes: "on", now: later(26 * HOUR) });
      expect(legacy.report?.skipped).toBe("legacy_snapshots");
      expect(
        describeGcReport(site.id, legacy.report ?? { started: "", modes: "", steps: {} }, false),
      ).toBe(`gc ${site.id}: skipped (legacy_snapshots)`);
    });

    it("takes one due site a run (oldest pass first) and leaves a leased one alone", async () => {
      const a = await setup("gc-a");
      const b = await setup("gc-b");
      const now = later(HOUR);
      const first = await run({ modes: "off", now });
      const second = await run({ modes: "off", now });
      expect(new Set([first.siteId, second.siteId])).toEqual(new Set([a.id, b.id]));
      expect((await run({ modes: "off", now })).siteId).toBeUndefined();
      // a day on, both are due again; a held lease keeps a run off the site
      const next = new Date(now.getTime() + DAY + 60_000);
      await sql().run(
        "UPDATE gc_state SET lease_token = 'other', lease_until = ? WHERE site_id = ?",
        [new Date(next.getTime() + 60_000).toISOString(), a.id],
      );
      expect((await run({ modes: "off", now: next })).siteId).toBe(b.id);
      expect(await run({ siteId: a.id, modes: "off", now: next })).toMatchObject({
        siteId: a.id,
        busy: true,
        more: true,
      });
    });

    it("a run out of budget saves its place; the next runs finish the pass", async () => {
      const site = await setup();
      await snapshotNow(site.id);
      const keys = ["1", "2", "3"].map((c) => nodeBodyKey(site.id, hex(c)));
      for (const key of keys) await ctx.blobs().put(key, bytes("{}"));
      const budget = { ...GC_BUDGETS.paid, objects: 1 };
      const now = later(25 * HOUR);
      const first = await run({ siteId: site.id, modes: "off,bodies:on", now, budget });
      expect(first.more).toBe(true);
      const saved = await sql().get<{ phase: string; cursor: string | null }>(
        "SELECT phase, cursor FROM gc_state WHERE site_id = ?",
        [site.id],
      );
      expect(saved?.phase).toBe("bodies");
      let last = first;
      // One object a run: since 3a-B2 the snapshot's own bodies are under the site key too.
      for (let i = 0; i < 100 && last.more; i++)
        last = await run({ siteId: site.id, modes: "off,bodies:on", now, budget });
      expect(last.more).toBe(false);
      expect(last.report?.steps.bodies?.deleted).toBe(3);
      for (const key of keys) expect(await has(key)).toBe(false);
    });
  });
}
