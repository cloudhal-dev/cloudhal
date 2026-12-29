/**
 * RFC-0059 3a-C (#767): release apply racing the bodies step, both orders, with `racingDriver`
 * and a sweep that runs the release tick at the race point.
 *
 * - The release commits first (between the mark and the `deleting` UPDATE): the re-check finds the
 *   body live (the working copy, the release's target, the new snapshot) and keeps it; the mark is
 *   dropped.
 * - The sweep is past its re-check (the body deleted, its row `deleting`) when the release is
 *   pinned: the `release_items` insert carries the writer guard (#815), so pinning is refused and
 *   no release names the body; once the quarantine is over the release pins and publishes. The
 *   apply's own guard stays as defence in depth.
 *
 * Called by `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import { TICK_BUDGETS } from "@cloudhal/schedules";
import type { BlobStore } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { GcInProgressError } from "./errors.ts";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { ReleaseService, runScheduledTick } from "./releases.ts";
import { seedStarterSite } from "./seed.ts";
import { agedBlobs } from "./testing-gc.ts";
import { racingDriver, type SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
/** The suite store's clock starts here (`describeSiteGraphStore`). */
const T0 = Date.UTC(2026, 9, 7, 20, 0, 0);
const HOUR = 3_600_000;
const MINUTE = 60_000;
const BODIES_ON = parseGcModes("off,bodies:on");

type NodeRow = { id: string; hash: string; rev: number; body: string };

export function gcReleaseSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-C release apply against the sweep", () => {
    const sql = () => ctx.sql();
    const published = async (siteId: string) =>
      ((await ctx.store().getSite(siteId)) as Site).publishedSnapshotId;
    const tick = (at: number) =>
      runScheduledTick({
        sql: sql(),
        blobs: ctx.blobs(),
        now: new Date(at),
        trigger: "cron",
        wake: "minute",
        budget: TICK_BUDGETS.free,
        log: () => {},
      });

    /**
     * A published site whose page went through version A (unreachable now: in no snapshot, not
     * the working copy) to B; A's body is held site-keyed, past the grace.
     */
    async function orphanedVersion() {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Release", slug: "release" });
      const live = await store.createSnapshot(site.id, { actor: person, reason: "publish" });
      await store.publish((await store.getSite(site.id)) as Site, live.id);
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
      return { site, a, key, live: live.id };
    }

    /** Version A back as the working copy, pinned by a release due at T0 + 2 h. */
    async function releaseVersionA(siteId: string, a: NodeRow): Promise<void> {
      await sql().run("UPDATE nodes SET hash = ?, rev = ?, body = ?, marked = NULL WHERE id = ?", [
        a.hash,
        a.rev,
        a.body,
        a.id,
      ]);
      const svc = new ReleaseService({ graph: ctx.store(), now: () => new Date(T0) });
      const { release } = await svc.create({
        siteId,
        set: [a.id],
        createdBy: robot,
        when: { at: new Date(T0 + 2 * HOUR).toISOString() },
      });
      await svc.schedule(siteId, release.id, {
        expectedRev: release.rev,
        approval: {
          kind: "person",
          by: { id: person.id, name: "Halil" },
          at: new Date(T0).toISOString(),
        },
      });
    }

    const DUE = T0 + 2 * HOUR + 41_000;

    it("the release commits first: the body is kept and its mark dropped", async () => {
      const { site, a, key, live } = await orphanedVersion();
      const racing = racingDriver(
        sql(),
        async () => {
          await releaseVersionA(site.id, a);
          const report = await tick(DUE);
          expect(report).toMatchObject({ ran: 1, failed: 0 });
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
      expect(await published(site.id)).not.toBe(live);
      expect(r.report?.steps.bodies).toMatchObject({ kept: 1, candidates: 0, deleted: 0 });
      expect(await ctx.blobs().head(key)).toBeTruthy();
      expect(
        (
          await sql().get<{ n: number }>("SELECT count(*) AS n FROM gc_objects WHERE site_id = ?", [
            site.id,
          ])
        )?.n,
      ).toBe(0);
    });

    it("the sweep is past its re-check: pinning is refused, and the release lands after the quarantine", async () => {
      const { site, a, key, live } = await orphanedVersion();
      const refused: unknown[] = [];
      const base = agedBlobs(ctx.blobs());
      const blobs: BlobStore = new Proxy(base, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop !== "deleteMany" || typeof value !== "function") return value;
          return async (keys: readonly string[]) => {
            await (value as (k: readonly string[]) => Promise<void>)(keys);
            refused.push(await releaseVersionA(site.id, a).catch((e: unknown) => e));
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
      // #815: the release's insert carries the writer guard, so pinning a body the sweep is deleting
      // is refused outright (409 gc_in_progress) and no release names it. Pinning had written the
      // target again under the site key (its `head` missed); that copy sits in the grace.
      expect(refused).toHaveLength(1);
      expect(refused[0]).toBeInstanceOf(GcInProgressError);
      expect(await ctx.blobs().head(key)).toBeTruthy();
      expect(await published(site.id)).toBe(live);
      expect(
        await sql().get("SELECT id FROM releases WHERE site_id = ?", [site.id]),
      ).toBeUndefined();
      // Inside the quarantine a retry is refused again.
      expect(await releaseVersionA(site.id, a).catch((e: unknown) => e)).toBeInstanceOf(
        GcInProgressError,
      );
      // The next pass after the quarantine drops the row; the retry then pins and publishes.
      await runGc({
        sql: sql(),
        blobs: agedBlobs(ctx.blobs()),
        modes: parseGcModes("off"),
        siteId: site.id,
        now: new Date(now + 16 * MINUTE),
      });
      await releaseVersionA(site.id, a);
      for (let m = 10; m <= 60 && (await published(site.id)) === live; m += 5)
        await tick(DUE + m * MINUTE);
      expect(await published(site.id)).not.toBe(live);
      expect(
        (
          await sql().get<{ state: string }>("SELECT state FROM releases WHERE site_id = ?", [
            site.id,
          ])
        )?.state,
      ).toBe("published");
    });
  });
}
