/**
 * RFC-0059 3a-C (#767): the writer guard against the sweep. A snapshot write whose fresh body is
 * `deleting` (being collected, or in its 15-minute quarantine) fails as a whole with
 * `GcInProgressError` (`gc_in_progress`) and writes nothing, on every driver; both orders of a
 * writer racing the bodies step end consistent:
 *
 * - writer first (it lands between the mark and the `deleting` UPDATE): the re-check sees the body
 *   live and keeps it;
 * - sweeper first (the writer lands after the delete): the writer is refused, again while the
 *   quarantine lasts, and succeeds after it (#876: with no pass in between).
 *
 * The body step's one live set a run is raced in `testing-gc-live-set.ts`, called from here.
 * Called by `describeSiteGraphStore` (better-sqlite3 and D1 with memory blobs, Durable Object
 * SQLite with SQL blobs).
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { GcInProgressError } from "./errors.ts";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS, GC_QUARANTINE_MS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { ReleaseService } from "./releases.ts";
import { seedStarterSite } from "./seed.ts";
import { SiteGraphStore } from "./store.ts";
import { agedBlobs } from "./testing-gc.ts";
import { gcLiveSetSuite } from "./testing-gc-live-set.ts";
import { racingDriver, type SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const HOUR = 3_600_000;
const MINUTE = 60_000;
const BODIES_ON = parseGcModes("off,bodies:on");

type NodeRow = { id: string; hash: string; rev: number; body: string };

export function gcRaceSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-C writer guard", () => {
    const sql = () => ctx.sql();
    const count = async (table: string, siteId: string) =>
      (
        await sql().get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE site_id = ?`, [
          siteId,
        ])
      )?.n ?? 0;
    const counts = async (siteId: string) => ({
      snapshots: await count("snapshots", siteId),
      buckets: await count("snapshot_buckets", siteId),
      history: await count("node_history", siteId),
    });
    const snapshot = (siteId: string) =>
      ctx.store().createSnapshot(siteId, { actor: person, reason: "manual" });

    /**
     * A site with a snapshot, then a page edited twice: its middle version (row `a`) is in no
     * snapshot and no longer the working copy, so its site-keyed body (planted) is unreachable.
     */
    async function orphanedVersion(): Promise<{ site: Site; a: NodeRow; key: string }> {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Guard", slug: "guard" });
      await snapshot(site.id);
      const page = (await store.listPages(site.id))[0];
      if (!page) throw new Error("the starter site has no page");
      const edited = await store.updatePage({ ...page, title: "Version A" });
      const a = await sql().get<NodeRow>("SELECT id, hash, rev, body FROM nodes WHERE id = ?", [
        page.id,
      ]);
      if (!a) throw new Error("no row");
      await store.updatePage({ ...edited, title: "Version B" });
      const key = nodeBodyKey(site.id, a.hash);
      await ctx.blobs().put(key, new TextEncoder().encode(a.body));
      return { site, a, key };
    }

    /** The working copy back at version A (as a writer restoring it would leave it). */
    const restore = (a: NodeRow) =>
      sql().run("UPDATE nodes SET hash = ?, rev = ?, body = ?, marked = NULL WHERE id = ?", [
        a.hash,
        a.rev,
        a.body,
        a.id,
      ]);

    it("a snapshot whose fresh body is being collected fails whole with gc_in_progress", async () => {
      const { site, a } = await orphanedVersion();
      await restore(a);
      const at = new Date().toISOString();
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [site.id, nodeBodyKey(site.id, a.hash), at, at],
      );
      const before = await counts(site.id);
      const error = await snapshot(site.id).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GcInProgressError);
      expect((error as GcInProgressError).code).toBe("gc_in_progress");
      expect(await counts(site.id)).toEqual(before);
      // `marked` (not yet deleting) does not refuse the write
      await sql().run(
        "UPDATE gc_objects SET state = 'marked', deleted_at = NULL WHERE site_id = ?",
        [site.id],
      );
      await snapshot(site.id);
      expect((await counts(site.id)).snapshots).toBe(before.snapshots + 1);
    });

    it("writer first: a body made live between the mark and the delete is kept", async () => {
      const { site, a, key } = await orphanedVersion();
      let wrote: unknown;
      const racing = racingDriver(
        sql(),
        async () => {
          await restore(a);
          wrote = await snapshot(site.id).catch((e: unknown) => e);
        },
        (q) => q.includes("SET state = 'deleting'"),
      );
      const r = await runGc({
        sql: racing,
        blobs: agedBlobs(ctx.blobs()),
        modes: BODIES_ON,
        budget: GC_BUDGETS.paid,
        siteId: site.id,
        now: new Date(Date.now() + 25 * HOUR),
      });
      expect(wrote).toMatchObject({ siteId: site.id });
      expect(r.report?.steps.bodies).toMatchObject({ kept: 1, candidates: 0, deleted: 0 });
      expect((await ctx.blobs().head(key)) ?? null).not.toBeNull();
      expect(await count("gc_objects", site.id)).toBe(0);
    });

    it("sweeper first: the writer is refused through the quarantine, then succeeds", async () => {
      const { site, a, key } = await orphanedVersion();
      const results: unknown[] = [];
      let before: Awaited<ReturnType<typeof counts>> | undefined;
      const base = agedBlobs(ctx.blobs());
      const blobs: BlobStore = new Proxy(base, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop !== "deleteMany" || typeof value !== "function") return value;
          return async (keys: readonly string[]) => {
            await (value as (k: readonly string[]) => Promise<void>)(keys);
            await restore(a);
            before = await counts(site.id);
            results.push(await snapshot(site.id).catch((e: unknown) => e));
          };
        },
      });
      const now = Date.now() + 25 * HOUR;
      const r = await runGc({
        sql: sql(),
        blobs,
        modes: BODIES_ON,
        budget: GC_BUDGETS.paid,
        siteId: site.id,
        now: new Date(now),
      });
      expect(r.report?.steps.bodies).toMatchObject({ candidates: 1, deleted: 1 });
      expect(results[0]).toBeInstanceOf(GcInProgressError);
      expect(await counts(site.id)).toEqual(before);
      // Since 3a-B2 the refused writer put the body back under the site key before its batch
      // failed: a fresh object nothing refers to yet, inside the grace.
      expect((await ctx.blobs().head(key)) ?? null).not.toBeNull();
      // a retry inside the quarantine is refused too
      expect(await snapshot(site.id).catch((e: unknown) => e)).toBeInstanceOf(GcInProgressError);
      // the next pass after the quarantine drops the row; the write goes through
      const after = await runGc({
        sql: sql(),
        blobs: agedBlobs(ctx.blobs()),
        modes: parseGcModes("off"),
        siteId: site.id,
        now: new Date(now + 16 * MINUTE),
      });
      expect(after.more).toBe(false);
      expect(await count("gc_objects", site.id)).toBe(0);
      const s = await snapshot(site.id);
      expect(s.siteId).toBe(site.id);
    });

    const plant = (siteId: string, key: string, deletedAt: string | null) =>
      sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [siteId, key, new Date(0).toISOString(), deletedAt],
      );

    it("the guard ends with the quarantine, not with the pass that drops the row (#876)", async () => {
      const { site, a, key } = await orphanedVersion();
      await restore(a);
      const deleted = Date.now();
      await plant(site.id, key, new Date(deleted).toISOString());
      const at = (ms: number) => () => new Date(deleted + ms);
      const store = (ms: number) =>
        new SiteGraphStore({ sql: sql(), blobs: ctx.blobs(), now: at(ms) });
      const save = (ms: number) =>
        store(ms).createSnapshot(site.id, { actor: person, reason: "manual" });
      const pin = (ms: number) =>
        new ReleaseService({ graph: store(ms), now: at(ms) }).create({
          siteId: site.id,
          set: [a.id],
          createdBy: person,
        });
      const last = GC_QUARANTINE_MS;
      for (const write of [save, pin]) {
        await expect(write(last - 1)).rejects.toBeInstanceOf(GcInProgressError);
        await expect(write(last)).rejects.toBeInstanceOf(GcInProgressError);
      }
      // Without `deleted_at` (a delete under way, or a run that died) it never ends by itself.
      await sql().run("UPDATE gc_objects SET deleted_at = NULL WHERE site_id = ?", [site.id]);
      for (const write of [save, pin])
        await expect(write(400 * 24 * HOUR)).rejects.toBeInstanceOf(GcInProgressError);
      await sql().run("UPDATE gc_objects SET deleted_at = ? WHERE site_id = ?", [
        new Date(deleted).toISOString(),
        site.id,
      ]);
      expect((await pin(last + 1)).release.items).toHaveLength(1);
      expect((await save(last + 1)).nodes.map((n) => n.hash)).toContain(a.hash);
      expect(await count("gc_objects", site.id)).toBe(1);
    });

    it("a writer that began before the delete is refused however late it commits (#876)", async () => {
      const { site, a, key } = await orphanedVersion();
      await restore(a);
      const began = Date.now();
      let now = began;
      // It finds the body held; then the sweep deletes it, and the writer sleeps for an hour.
      const blobs: BlobStore = new Proxy(ctx.blobs(), {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (typeof value !== "function") return value;
          if (prop !== "head") return value.bind(target);
          return async (k: string) => {
            const found = await target.head(k);
            if (k === key && now === began) {
              await target.delete(key);
              await plant(site.id, key, new Date(began + 1).toISOString());
              now = began + HOUR;
            }
            return found;
          };
        },
      });
      const store = new SiteGraphStore({ sql: sql(), blobs, now: () => new Date(now) });
      const input = { actor: person, reason: "manual" } as const;
      await expect(store.createSnapshot(site.id, input)).rejects.toBeInstanceOf(GcInProgressError);
      // Its next try begins after the quarantine, finds the body gone and writes it.
      const s = await store.createSnapshot(site.id, input);
      expect(s.nodes.map((n) => n.hash)).toContain(a.hash);
      expect(await ctx.blobs().head(key)).toBeTruthy();
    });

    it("a run that stalled before its delete still starts a whole quarantine (#876)", async () => {
      const { site, key } = await orphanedVersion();
      const now = new Date(Date.now() + 25 * HOUR);
      let elapsed = 0;
      const blobs: BlobStore = new Proxy(agedBlobs(ctx.blobs()), {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop === "deleteMany") elapsed = HOUR;
          return value;
        },
      });
      const run = { sql: sql(), modes: BODIES_ON, budget: GC_BUDGETS.paid, siteId: site.id };
      const r = await runGc({ ...run, blobs, now, clock: () => elapsed });
      expect(r.report?.steps.bodies?.deleted).toBe(1);
      const row = await sql().get<{ deleted_at: string }>(
        "SELECT deleted_at FROM gc_objects WHERE key = ?",
        [key],
      );
      expect(row?.deleted_at).toBe(new Date(now.getTime() + HOUR).toISOString());
    });

    it("a tick that arrives late starts the quarantine at the delete, not at its schedule (#876)", async () => {
      const { site, key } = await orphanedVersion();
      const scheduled = new Date(Date.now() + 25 * HOUR);
      const run = { sql: sql(), modes: BODIES_ON, budget: GC_BUDGETS.paid, siteId: site.id };
      const arrived = scheduled.getTime() + HOUR;
      const blobs = agedBlobs(ctx.blobs());
      const r = await runGc({ ...run, blobs, now: scheduled, clock: () => arrived });
      expect(r.report?.steps.bodies?.deleted).toBe(1);
      const row = await sql().get<{ deleted_at: string }>(
        "SELECT deleted_at FROM gc_objects WHERE key = ?",
        [key],
      );
      expect(row?.deleted_at).toBe(new Date(arrived).toISOString());
    });

    it("a body written again under an expired row gets a new grace, mark and re-check (#876)", async () => {
      const { site, key } = await orphanedVersion();
      await plant(site.id, key, new Date(Date.now() - HOUR).toISOString());
      const pass = async (hours: number, blobs: BlobStore) =>
        (
          await runGc({
            ...{ sql: sql(), blobs, modes: BODIES_ON, budget: GC_BUDGETS.paid, siteId: site.id },
            now: new Date(Date.now() + hours * HOUR),
          })
        ).report?.steps.bodies?.deleted;
      const there = async () => Boolean(await ctx.blobs().head(key));
      // Old and dead as it is, the pass that meets the expired row only drops the row.
      expect(await pass(25, agedBlobs(ctx.blobs()))).toBe(0);
      expect([await there(), await count("gc_objects", site.id)]).toEqual([true, 0]);
      // The next one judges the body afresh, and takes it.
      expect(await pass(50, agedBlobs(ctx.blobs()))).toBe(1);
      expect(await there()).toBe(false);
    });
  });
  gcLiveSetSuite(ctx);
}
