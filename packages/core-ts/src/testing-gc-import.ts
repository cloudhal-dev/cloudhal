/**
 * RFC-0059 3a-C (#767): sync import against the sweep. `importSite` commits in batches of 500
 * statements, so the first batch leads with the writer guard and the site's import hold
 * (`gc/import-hold.ts`): a body being collected stops the import before any snapshot write, a
 * live sweep lease refuses it (`gc_in_progress`), and no sweep starts on the site between its
 * batches while the hold lasts; an expired hold leaves the site to the next sweep.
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
import { exportSite, importSite } from "./sync.ts";
import { importSnapshotStatements } from "./sync-import-trees.ts";
import { agedBlobs } from "./testing-gc.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const HOUR = 3_600_000;

/** The statements before the first snapshot write: the guard and the hold. */
export const frontOf = (statements: readonly SqlStatement[]) => {
  const at = statements.findIndex(
    (s) => !s.sql.includes("gc_objects") && !s.sql.includes("gc_state"),
  );
  return at < 0 ? statements.length : at;
};

/** `sql`, telling `on` about each batch before it runs. */
const watching = (
  sql: SqlDriver,
  on: (statements: readonly SqlStatement[]) => void,
): SqlDriver => ({
  name: sql.name,
  get: (q, p) => sql.get(q, p),
  all: (q, p) => sql.all(q, p),
  run: (q, p) => sql.run(q, p),
  batch: (s) => {
    on(s);
    return sql.batch(s);
  },
  exec: (q) => sql.exec(q),
  close: async () => {},
});

export function gcImportSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-C sync import against the sweep", () => {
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

    /**
     * A site whose second snapshot is in the bundle but not in the store: the page version it
     * adds (`hash`) is held as a site-keyed body that nothing refers to, as a body uploaded before
     * the batch that refers to it.
     */
    async function pendingImport() {
      const store = ctx.store();
      const site: Site = await seedStarterSite(store, { name: "Import", slug: "import" });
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
      const bundle = await exportSite(pair(), site.id);
      // Back to before s2: its row, its own tree records and the working copy's version.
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
      const hash = after?.hash ?? "";
      const key = nodeBodyKey(site.id, hash);
      await ctx.blobs().put(key, new TextEncoder().encode("{}"));
      const added = new Set([s2.id]);
      const { statements } = await importSnapshotStatements(pair(), bundle, added);
      return { site, s2, key, statements, front: frontOf(statements) };
    }

    const sweep = (siteId: string | undefined, now: Date, key: string) =>
      runGc({
        sql: sql(),
        blobs: agedBlobs(ctx.blobs(), new Map([[key, new Date(0)]])),
        modes: parseGcModes("off,bodies:on"),
        budget: GC_BUDGETS.paid,
        now,
        ...(siteId ? { siteId } : {}),
      });

    it("no sweep starts between an import's batches while its hold lasts; the hold expires", async () => {
      const { site, s2, key, statements, front } = await pendingImport();
      expect(front).toBeGreaterThan(0);
      // The import's first batch: the guard and the hold.
      await sql().batch(statements.slice(0, front));
      expect((await lease(site.id))?.lease_token?.startsWith(IMPORT_HOLD_PREFIX)).toBe(true);
      // A sweep between the batches: the body is past its grace and nothing refers to it yet.
      const now = new Date();
      expect(await sweep(site.id, now, key)).toMatchObject({ siteId: site.id, busy: true });
      expect((await sweep(undefined, now, key)).siteId).toBeUndefined();
      expect(await ctx.blobs().head(key)).toBeTruthy();
      // The later batch refers to the body.
      await sql().batch(statements.slice(front));
      expect(await count("snapshots", site.id)).toBe(2);
      // An hour on, the hold has run out: the next sweep takes the site and keeps the body.
      const later = await sweep(site.id, new Date(now.getTime() + HOUR + 60_000), key);
      expect(later.busy).toBeUndefined();
      expect(later.siteId).toBe(site.id);
      // (An import records no bucket blobs, so this pass may skip the site until the backfill.)
      expect(later.report?.steps.bodies?.deleted ?? 0).toBe(0);
      expect(await ctx.blobs().head(key)).toBeTruthy();
      expect(await sql().get("SELECT 1 AS x FROM snapshots WHERE id = ?", [s2.id])).toBeTruthy();
    });

    it("a live sweep lease refuses the import's first batch with gc_in_progress", async () => {
      const { site, statements, front } = await pendingImport();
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
      expect(
        await Promise.reject(error)
          .catch(gcConflict(site.id))
          .catch((e: unknown) => e),
      ).toBeInstanceOf(GcInProgressError);
      expect(await lease(site.id)).toEqual({ lease_token: "gc_running", lease_until: until });
      expect(await count("snapshot_buckets", site.id)).toBe(buckets);
      expect(await count("gc_objects", site.id)).toBe(0);
      // Once the sweep's lease has run out, the same batch takes the hold.
      await sql().run("UPDATE gc_state SET lease_until = ? WHERE site_id = ?", [
        new Date(Date.now() - 1000).toISOString(),
        site.id,
      ]);
      await sql().batch(statements.slice(0, front));
      expect((await lease(site.id))?.lease_token?.startsWith(IMPORT_HOLD_PREFIX)).toBe(true);
    });

    it("every import that writes nodes or snapshots renews the hold with its last write (RFC-0063 §2)", async () => {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Import", slug: "import" });
      await snapshot(site.id);
      const old = await exportSite(pair(), site.id);
      const page = (await store.listPages(site.id))[0];
      if (!page) throw new Error("the starter site has no page");
      await store.updatePage({ ...page, title: "Later" });
      expect(await lease(site.id)).toBeUndefined();
      const tokens = new Set<string | null | undefined>();
      const renewed = async () => {
        const token = (await lease(site.id))?.lease_token;
        expect(token?.startsWith(IMPORT_HOLD_PREFIX)).toBe(true);
        expect(tokens.has(token)).toBe(false);
        tokens.add(token);
      };
      // Nodes only: the target has the snapshot.
      expect((await importSite(pair(), old, { mode: "replace" })).snapshots).toBe(0);
      await renewed();
      // In the batch that writes the nodes: a reader cannot see the one without the other.
      const batches: { nodes: boolean; hold: boolean }[] = [];
      const seen = watching(sql(), (s) =>
        batches.push({
          nodes: s.some((x) => x.sql.startsWith("INSERT INTO nodes ")),
          hold: s.some((x) => x.sql.startsWith("UPDATE gc_state SET lease_token")),
        }),
      );
      await store.updatePage({
        ...((await store.getPage(page.id)) as typeof page),
        title: "Again",
      });
      await importSite({ sql: seen, blobs: ctx.blobs() }, old, { mode: "replace" });
      expect(batches.filter((b) => b.nodes)).toEqual([{ nodes: true, hold: true }]);
      await renewed();
      // Snapshots only: the last batch renews what the first one took.
      const s2 = await snapshot(site.id);
      const more = await exportSite(pair(), site.id);
      await sql().run("DELETE FROM snapshots WHERE id = ?", [s2.id]);
      batches.length = 0;
      const added = await importSite({ sql: seen, blobs: ctx.blobs() }, more);
      expect(added).toMatchObject({ snapshots: 1, nodes: { unchanged: true } });
      expect(batches.at(-1)).toEqual({ nodes: false, hold: true });
      expect(batches.filter((b) => b.hold)).toHaveLength(2);
      await renewed();
      // Nothing to write: nothing a reader could have missed, so the token stays.
      await importSite(pair(), more);
      expect(tokens.has((await lease(site.id))?.lease_token)).toBe(true);
    });

    it("an import whose body is being collected writes no snapshot or bucket row", async () => {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Import", slug: "import" });
      await snapshot(site.id);
      const bundle = await exportSite(pair(), site.id);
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
      // The guard leads the first snapshot batch, so the import stops before any snapshot write.
      expect(isGcGuardError(error)).toBe(true);
      expect(await count("snapshots", site.id)).toBe(0);
      expect(await count("snapshot_buckets", site.id)).toBe(0);
      expect(await count("node_history", site.id)).toBe(0);
      // `importSite` (PM-owned) passes the raw failure on; the API and MCP map it to gc_in_progress.
      expect(
        await Promise.reject(error)
          .catch(gcConflict(site.id))
          .catch((e: unknown) => e),
      ).toBeInstanceOf(GcInProgressError);
    });
  });
}
