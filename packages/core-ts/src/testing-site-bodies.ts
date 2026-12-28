/**
 * RFC-0059 3a-B2 (#766): every body writer puts `nodes/<siteId>/<hash>.json`, and its existence
 * check looks at the site key only, so a body held only under the old global key is written again
 * under the site key (the global copy stays). Snapshot create, release apply, release pinning (its
 * `head`-gated cap) and sync import; the writer guard against a body the sweep is deleting; and
 * an import's bodies, written before its first batch's guard and hold, inside the sweep's grace.
 * Called by `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import { ScheduleError, TICK_BUDGETS } from "@cloudhal/schedules";
import { describe, expect, it } from "vitest";
import { GcInProgressError, isGcGuardError } from "./errors.ts";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { globalBodyKey, nodeBodyKey, nodeBodyPrefix } from "./node-bodies.ts";
import { ReleaseService, runScheduledTick } from "./releases.ts";
import { seedStarterSite } from "./seed.ts";
import { exportSite, importSite } from "./sync.ts";
import { agedBlobs } from "./testing-gc.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
/** The suite store's clock starts here (`describeSiteGraphStore`). */
const T0 = Date.UTC(2026, 9, 7, 20, 0, 0);
const HOUR = 3_600_000;

type NodeRow = { id: string; hash: string; body: string };

export function siteBodiesSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-B2 site-keyed body writes", () => {
    const sql = () => ctx.sql();
    const pair = () => ({ sql: sql(), blobs: ctx.blobs() });
    const has = async (key: string) => (await ctx.blobs().head(key)) !== null;
    const setup = (slug: string): Promise<Site> =>
      seedStarterSite(ctx.store(), { name: "Bodies", slug });
    const row = async (id: string) => {
      const r = await sql().get<NodeRow>("SELECT id, hash, body FROM nodes WHERE id = ?", [id]);
      if (!r) throw new Error(`no row ${id}`);
      return r;
    };
    /** Moves a body from the site key to the global key, as one written before B2 sits. */
    const toGlobal = async (siteId: string, hash: string, body: string) => {
      await ctx.blobs().put(globalBodyKey(hash), new TextEncoder().encode(body));
      await ctx.blobs().delete(nodeBodyKey(siteId, hash));
    };
    /** Two pages of the site, each with a new working-copy version no snapshot holds. */
    const editedPages = async (site: Site) => {
      const store = ctx.store();
      const pages = (await store.listPages(site.id)).slice(0, 2);
      if (pages.length < 2) throw new Error("the starter site has fewer than two pages");
      for (const p of pages) await store.updatePage({ ...p, title: `${p.title} (edited)` });
      return Promise.all(pages.map((p) => row(p.id)));
    };

    it("a snapshot writes its fresh bodies under the site key, also ones held only globally", async () => {
      const site = await setup("snap-bodies");
      const first = await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      for (const n of first.nodes) {
        expect(await has(nodeBodyKey(site.id, n.hash))).toBe(true);
        expect(await has(globalBodyKey(n.hash))).toBe(false);
      }
      const [a] = await editedPages(site);
      if (!a) throw new Error("no page");
      // An old writer stored A's body globally; the snapshot still writes the site's copy.
      await ctx.blobs().put(globalBodyKey(a.hash), new TextEncoder().encode(a.body));
      await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      expect(await has(nodeBodyKey(site.id, a.hash))).toBe(true);
      expect(await has(globalBodyKey(a.hash))).toBe(true);
    });

    it("the writer guard refuses a snapshot whose global-only body's site key is being deleted", async () => {
      const site = await setup("snap-guard");
      await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      const [a] = await editedPages(site);
      if (!a) throw new Error("no page");
      await ctx.blobs().put(globalBodyKey(a.hash), new TextEncoder().encode(a.body));
      const key = nodeBodyKey(site.id, a.hash);
      const at = new Date().toISOString();
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [site.id, key, at, at],
      );
      const before = (await ctx.store().listSnapshots(site.id)).length;
      const error = await ctx
        .store()
        .createSnapshot(site.id, { actor: person, reason: "manual" })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(GcInProgressError);
      expect((await ctx.store().listSnapshots(site.id)).length).toBe(before);
      // The quarantine over (the row gone), the same snapshot lands and names the site's copy.
      await sql().run("DELETE FROM gc_objects WHERE site_id = ?", [site.id]);
      await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      expect(await has(key)).toBe(true);
      expect(await has(globalBodyKey(a.hash))).toBe(true);
    });

    it("release pinning writes targets under the site key; its head-gated cap counts writes", async () => {
      const site = await setup("pin-bodies");
      const live = await ctx.store().createSnapshot(site.id, { actor: person, reason: "publish" });
      await ctx.store().publish((await ctx.store().getSite(site.id)) as Site, live.id);
      const [a, b] = await editedPages(site);
      if (!a || !b) throw new Error("no pages");
      // A's body is held only globally: the site key lacks it, so pinning writes it (and counts it).
      await ctx.blobs().put(globalBodyKey(a.hash), new TextEncoder().encode(a.body));
      const svc = new ReleaseService({
        graph: ctx.store(),
        now: () => new Date(T0),
        maxNewBodies: 1,
      });
      const pin = () => svc.create({ siteId: site.id, set: [a.id, b.id], createdBy: robot });
      // Two writes over a cap of one: refused after the first.
      const refused = await pin().catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ScheduleError);
      expect((refused as ScheduleError).code).toBe("too_many_items");
      expect([
        await has(nodeBodyKey(site.id, a.hash)),
        await has(nodeBodyKey(site.id, b.hash)),
      ]).toContain(false);
      // Again: the body written last time costs a `head` and no write, so one write fits the cap.
      await pin();
      for (const r of [a, b]) expect(await has(nodeBodyKey(site.id, r.hash))).toBe(true);
      expect(await has(globalBodyKey(a.hash))).toBe(true);
      expect(await has(globalBodyKey(b.hash))).toBe(false);
    });

    it("the writer guard rolls back a release whose pinned body is being deleted (#815)", async () => {
      const site = await setup("pin-guard");
      const live = await ctx.store().createSnapshot(site.id, { actor: person, reason: "publish" });
      await ctx.store().publish((await ctx.store().getSite(site.id)) as Site, live.id);
      const [a, b] = await editedPages(site);
      if (!a || !b) throw new Error("no pages");
      const svc = new ReleaseService({ graph: ctx.store(), now: () => new Date(T0) });
      // The sweep re-checked A's body before the items landed: it is `deleting` (or quarantined).
      const key = nodeBodyKey(site.id, a.hash);
      const at = new Date().toISOString();
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [site.id, key, at, at],
      );
      const refused = await svc
        .create({ siteId: site.id, set: [a.id, b.id], createdBy: robot })
        .catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(GcInProgressError);
      // Nothing was inserted: no release, no items naming the body.
      expect(await svc.list(site.id)).toEqual([]);
      const items = await sql().get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM release_items WHERE site_id = ?",
        [site.id],
      );
      expect(Number(items?.n ?? 0)).toBe(0);
      // A re-pin is guarded the same way.
      await sql().run("DELETE FROM gc_objects WHERE site_id = ?", [site.id]);
      const { release } = await svc.create({ siteId: site.id, set: [b.id], createdBy: robot });
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [site.id, key, at, at],
      );
      const repin = await svc
        .addItems(site.id, release.id, { set: [a.id], expectedRev: release.rev })
        .catch((e: unknown) => e);
      expect(repin).toBeInstanceOf(GcInProgressError);
      const kept = await svc.get(site.id, release.id);
      expect(kept.release.rev).toBe(release.rev);
      expect(kept.release.items.map((i) => i.nodeId)).toEqual([b.id]);
      // The quarantine over, the same pin lands.
      await sql().run("DELETE FROM gc_objects WHERE site_id = ?", [site.id]);
      const added = await svc.addItems(site.id, release.id, {
        set: [a.id],
        expectedRev: release.rev,
      });
      expect(added.release.items.map((i) => i.nodeId).sort()).toEqual([a.id, b.id].sort());
    });

    it("release apply writes a never-published site's node body under the site key", async () => {
      const site = await setup("apply-bodies");
      const [a] = await editedPages(site);
      if (!a) throw new Error("no page");
      const siteRow = await row(site.id);
      expect(await has(nodeBodyKey(site.id, siteRow.hash))).toBe(false);
      const svc = new ReleaseService({ graph: ctx.store(), now: () => new Date(T0) });
      const { release } = await svc.create({
        siteId: site.id,
        set: [a.id],
        createdBy: robot,
        when: { at: new Date(T0 + 2 * HOUR).toISOString() },
      });
      await svc.schedule(site.id, release.id, {
        expectedRev: release.rev,
        approval: {
          kind: "person",
          by: { id: person.id, name: "Halil" },
          at: new Date(T0).toISOString(),
        },
      });
      const report = await runScheduledTick({
        sql: sql(),
        blobs: ctx.blobs(),
        now: new Date(T0 + 2 * HOUR + 41_000),
        trigger: "cron",
        wake: "minute",
        budget: TICK_BUDGETS.free,
        log: () => {},
      });
      expect(report).toMatchObject({ ran: 1, failed: 0 });
      expect((await ctx.store().getSite(site.id))?.publishedSnapshotId).toBeDefined();
      expect(await has(nodeBodyKey(site.id, siteRow.hash))).toBe(true);
      expect(await has(globalBodyKey(siteRow.hash))).toBe(false);
    });

    it("an import writes the bodies its site key lacks, also ones the target holds only globally", async () => {
      const site = await setup("import-bodies");
      const snap = await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      const bundle = await exportSite(pair(), site.id);
      const page = snap.nodes.find((n) => n.kind === "page");
      if (!page) throw new Error("no page ref");
      const text = bundle.blobs[page.hash] as string;
      await toGlobal(site.id, page.hash, text);
      const result = await importSite(pair(), bundle);
      expect(result.blobs).toBe(1);
      expect(await has(nodeBodyKey(site.id, page.hash))).toBe(true);
      expect(await has(globalBodyKey(page.hash))).toBe(true);
      // Every body of the site is under its key again; a second import writes none.
      for (const n of snap.nodes) expect(await has(nodeBodyKey(site.id, n.hash))).toBe(true);
      expect((await importSite(pair(), bundle)).blobs).toBe(0);
      expect(
        (await ctx.blobs().list("nodes/")).filter((k) => !k.startsWith(nodeBodyPrefix(site.id))),
      ).toEqual([globalBodyKey(page.hash)]);
    });

    it("a body an import writes before its first batch is inside the sweep's grace", async () => {
      const site = await setup("import-grace");
      await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      const page = (await ctx.store().listPages(site.id))[0];
      if (!page) throw new Error("no page");
      const before = await row(page.id);
      await ctx.store().updatePage({ ...page, title: "Imported version" });
      const s2 = await ctx.store().createSnapshot(site.id, { actor: person, reason: "manual" });
      const bundle = await exportSite(pair(), site.id);
      const ref = s2.nodes.find((n) => n.id === page.id);
      if (!ref) throw new Error("no ref");
      // The target before s2: no row, no bucket of its own, no body; then a sweep holds the lease.
      await sql().run("DELETE FROM snapshots WHERE id = ?", [s2.id]);
      await sql().run("DELETE FROM node_history WHERE snapshot_id = ?", [s2.id]);
      await sql().run(
        `DELETE FROM snapshot_buckets WHERE site_id = ? AND hash NOT IN (
  SELECT json_extract(e.value, '$[1]') FROM snapshots s, json_each(s.tree, '$.buckets') e WHERE s.site_id = ?)`,
        [site.id, site.id],
      );
      const key = nodeBodyKey(site.id, ref.hash);
      await ctx.blobs().delete(key);
      await sql().run("INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", [site.id]);
      await sql().run(
        "UPDATE gc_state SET lease_token = 'gc_running', lease_until = ? WHERE site_id = ?",
        [new Date(Date.now() + 60_000).toISOString(), site.id],
      );
      // The import writes the body, then its first batch is refused: the body lands, unreferenced.
      const written = Date.now();
      const error = await importSite(pair(), bundle).catch((e: unknown) => e);
      expect(isGcGuardError(error)).toBe(true);
      expect(await has(key)).toBe(true);
      // Nothing refers to it: the working copy back at the version before.
      await sql().run("UPDATE nodes SET hash = ?, body = ?, rev = rev - 1 WHERE id = ?", [
        before.hash,
        before.body,
        page.id,
      ]);
      await sql().run(
        "UPDATE gc_state SET lease_token = NULL, lease_until = NULL WHERE site_id = ?",
        [site.id],
      );
      const sweep = (at: number) =>
        runGc({
          sql: sql(),
          blobs: agedBlobs(ctx.blobs(), new Map([[key, new Date(written)]])),
          modes: parseGcModes("off,bodies:on"),
          budget: GC_BUDGETS.paid,
          siteId: site.id,
          now: new Date(at),
        });
      // A sweep in the window between the body and the batch (an hour on) keeps it: it is young.
      const soon = await sweep(written + HOUR);
      expect(soon.report?.steps.bodies).toMatchObject({ candidates: 0, deleted: 0 });
      expect(await has(key)).toBe(true);
      // Only the grace kept it: a day on, nothing referring to it, the sweep takes it.
      await sql().run("UPDATE gc_state SET swept_at = NULL WHERE site_id = ?", [site.id]);
      const late = await sweep(written + 25 * HOUR);
      expect(late.report?.steps.bodies?.candidates).toBe(1);
      expect(await has(key)).toBe(false);
    });
  });
}
