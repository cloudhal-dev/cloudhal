/**
 * RFC-0059 3a-C (#786): the `cloudhal.site-bundle@2` import against the sweep. An `@2` bundle is
 * read as the `@1` it names (`bundleAsV1`) before any check, so its snapshot and bucket rows are
 * written by the same `importSnapshotStatements` as `@1`'s, behind the same front
 * (`gc/import-hold.ts`). These cases pin that on the real plan (`prepareImport`) and on
 * `importSite`'s first batch: the hold keeps a sweep off the site between batches, a live sweep
 * lease refuses the import, and a body being collected stops it before any snapshot or bucket row.
 * Called by `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { GcInProgressError, gcConflict, isGcGuardError } from "./errors.ts";
import { IMPORT_HOLD_PREFIX } from "./gc/import-hold.ts";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { seedStarterSite } from "./seed.ts";
import { deleteSiteData } from "./site-delete.ts";
import { exportSite, importSite, SITE_BUNDLE_FORMAT_V2, type SiteBundleV2 } from "./sync.ts";
import { prepareImport } from "./sync-plan.ts";
import { agedBlobs } from "./testing-gc.ts";
import { frontOf } from "./testing-gc-import.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const HOUR = 3_600_000;

/** `sql` whose first `batch` is followed by `after` (a sweep between an import's batches). */
function afterFirstBatch(sql: SqlDriver, after: () => Promise<void>): SqlDriver {
  let first = true;
  return {
    name: `${sql.name}+first-batch`,
    get: (q, p) => sql.get(q, p),
    all: (q, p) => sql.all(q, p),
    run: (q, p) => sql.run(q, p),
    batch: async (s: readonly SqlStatement[]) => {
      const out = await sql.batch(s);
      if (first) {
        first = false;
        await after();
      }
      return out;
    },
    exec: (q) => sql.exec(q),
    close: async () => {},
  };
}

/** Every row of an `@2` export carries its tree: the bundle really is the tree format. */
function expectTreeBundle(bundle: SiteBundleV2): void {
  expect(bundle.format).toBe(SITE_BUNDLE_FORMAT_V2);
  expect(Object.keys(bundle.buckets).length).toBeGreaterThan(0);
  for (const row of bundle.snapshots) expect(typeof row.root).toBe("string");
}

export function gcImportV2Suite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-C @2 bundle import against the sweep (#786)", () => {
    const sql = () => ctx.sql();
    const pair = () => ({ sql: sql(), blobs: ctx.blobs() });
    const count = async (table: string, siteId: string) =>
      (
        await sql().get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE site_id = ?`, [
          siteId,
        ])
      )?.n ?? 0;
    const snapshot = (siteId: string) =>
      ctx.store().createSnapshot(siteId, { actor: person, reason: "manual" });
    const lease = (siteId: string) =>
      sql().get<{ lease_token: string | null; lease_until: string | null }>(
        "SELECT lease_token, lease_until FROM gc_state WHERE site_id = ?",
        [siteId],
      );
    const sweep = (siteId: string | undefined, now: Date, key: string) =>
      runGc({
        sql: sql(),
        blobs: agedBlobs(ctx.blobs(), new Map([[key, new Date(0)]])),
        modes: parseGcModes("off,bodies:on"),
        budget: GC_BUDGETS.paid,
        now,
        ...(siteId ? { siteId } : {}),
      });

    /**
     * A site whose second snapshot is in an `@2` bundle but not in the store, with the page
     * version it adds held as a site-keyed body nothing refers to yet (`testing-gc-import.ts`'s
     * setup, exported as `@2`).
     */
    async function pendingV2Import() {
      const store = ctx.store();
      const site: Site = await seedStarterSite(store, { name: "Import v2", slug: "import-v2" });
      await snapshot(site.id);
      const page = (await store.listPages(site.id))[0];
      if (!page) throw new Error("the starter site has no page");
      const before = await sql().get<{ hash: string; rev: number; body: string }>(
        "SELECT hash, rev, body FROM nodes WHERE id = ?",
        [page.id],
      );
      await store.updatePage({ ...page, title: "Imported version" });
      const s2 = await snapshot(site.id);
      const after = await sql().get<{ hash: string }>("SELECT hash FROM nodes WHERE id = ?", [
        page.id,
      ]);
      const bundle = await exportSite(pair(), site.id, { format: SITE_BUNDLE_FORMAT_V2 });
      expectTreeBundle(bundle);
      await sql().run("DELETE FROM snapshots WHERE id = ?", [s2.id]);
      await sql().run(
        `DELETE FROM snapshot_buckets WHERE site_id = ? AND hash NOT IN (
  SELECT json_extract(e.value, '$[1]') FROM snapshots s, json_each(s.tree, '$.buckets') e WHERE s.site_id = ?)`,
        [site.id, site.id],
      );
      await sql().run("UPDATE nodes SET hash = ?, rev = ?, body = ?, marked = NULL WHERE id = ?", [
        before?.hash ?? null,
        before?.rev ?? null,
        before?.body ?? null,
        page.id,
      ]);
      const key = nodeBodyKey(site.id, after?.hash ?? "");
      await ctx.blobs().put(key, new TextEncoder().encode("{}"));
      // The real plan of the `@2` bundle: its snapshot writes are what `importSite` batches first.
      const { plan, writes } = await prepareImport(pair(), bundle, { mode: "replace" });
      expect(plan.snapshots).toEqual([s2.id]);
      const statements = writes.snapshots;
      return { site, s2, key, bundle, statements, front: frontOf(statements) };
    }

    it("no sweep starts between an @2 import's batches while its hold lasts; the held body survives", async () => {
      const { site, s2, key, statements, front } = await pendingV2Import();
      expect(front).toBeGreaterThan(0);
      await sql().batch(statements.slice(0, front));
      expect((await lease(site.id))?.lease_token?.startsWith(IMPORT_HOLD_PREFIX)).toBe(true);
      const now = new Date();
      expect(await sweep(site.id, now, key)).toMatchObject({ siteId: site.id, busy: true });
      expect((await sweep(undefined, now, key)).siteId).toBeUndefined();
      expect(await ctx.blobs().head(key)).toBeTruthy();
      await sql().batch(statements.slice(front));
      expect(await count("snapshots", site.id)).toBe(2);
      const later = await sweep(site.id, new Date(now.getTime() + HOUR + 60_000), key);
      expect(later.busy).toBeUndefined();
      expect(later.siteId).toBe(site.id);
      expect(later.report?.steps.bodies?.deleted ?? 0).toBe(0);
      expect(await ctx.blobs().head(key)).toBeTruthy();
      expect(await sql().get("SELECT 1 AS x FROM snapshots WHERE id = ?", [s2.id])).toBeTruthy();
    });

    it("importSite's first batch of an @2 bundle takes the hold before the sweep can run", async () => {
      const { site, s2, key, bundle } = await pendingV2Import();
      let between: Awaited<ReturnType<typeof sweep>> | undefined;
      const racing = afterFirstBatch(sql(), async () => {
        between = await sweep(site.id, new Date(), key);
      });
      await importSite({ sql: racing, blobs: ctx.blobs() }, bundle, { mode: "replace" });
      expect(between).toMatchObject({ siteId: site.id, busy: true });
      expect(await ctx.blobs().head(key)).toBeTruthy();
      expect(await sql().get("SELECT 1 AS x FROM snapshots WHERE id = ?", [s2.id])).toBeTruthy();
    });

    it("a live sweep lease refuses an @2 import's first batch with gc_in_progress", async () => {
      const { site, s2, bundle, statements, front } = await pendingV2Import();
      const until = new Date(Date.now() + 60_000).toISOString();
      await sql().run("INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", [site.id]);
      await sql().run(
        "UPDATE gc_state SET lease_token = 'gc_running', lease_until = ? WHERE site_id = ?",
        [until, site.id],
      );
      const buckets = await count("snapshot_buckets", site.id);
      const error = await sql()
        .batch(statements.slice(0, front + 1))
        .catch((e: unknown) => e);
      expect(isGcGuardError(error)).toBe(true);
      // The whole import too: refused before any snapshot or bucket row.
      const whole = await importSite(pair(), bundle, { mode: "replace" }).catch((e: unknown) => e);
      expect(isGcGuardError(whole)).toBe(true);
      for (const e of [error, whole])
        expect(
          await Promise.reject(e)
            .catch(gcConflict(site.id))
            .catch((x: unknown) => x),
        ).toBeInstanceOf(GcInProgressError);
      expect(await lease(site.id)).toEqual({ lease_token: "gc_running", lease_until: until });
      expect(await count("snapshot_buckets", site.id)).toBe(buckets);
      expect(await sql().get("SELECT 1 AS x FROM snapshots WHERE id = ?", [s2.id])).toBeFalsy();
      expect(await count("gc_objects", site.id)).toBe(0);
    });

    it("an @2 import whose body is being collected writes no snapshot or bucket row", async () => {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Import v2", slug: "import-v2" });
      await snapshot(site.id);
      const bundle = await exportSite(pair(), site.id, { format: SITE_BUNDLE_FORMAT_V2 });
      expectTreeBundle(bundle);
      const page = await sql().get<{ hash: string }>(
        "SELECT hash FROM nodes WHERE site_id = ? AND kind = 'page' LIMIT 1",
        [site.id],
      );
      await deleteSiteData(pair(), site.id);
      const at = new Date().toISOString();
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at, deleted_at) VALUES (?, 'body', ?, 'deleting', ?, ?)",
        [site.id, nodeBodyKey(site.id, page?.hash ?? ""), at, at],
      );
      const error = await importSite(pair(), bundle).catch((e: unknown) => e);
      expect(isGcGuardError(error)).toBe(true);
      expect(await count("snapshots", site.id)).toBe(0);
      expect(await count("snapshot_buckets", site.id)).toBe(0);
      expect(await count("node_history", site.id)).toBe(0);
      expect(await count("nodes", site.id)).toBe(0);
      expect(
        await Promise.reject(error)
          .catch(gcConflict(site.id))
          .catch((e: unknown) => e),
      ).toBeInstanceOf(GcInProgressError);
    });
  });
}
