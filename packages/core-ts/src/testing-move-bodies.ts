/**
 * RFC-0059 3a-B2 (#766): `cloudhal gc --move-bodies` (`gc/move-bodies.ts`). A site whose bodies
 * all sit under the old global key, as before B2: the run copies under the site key exactly the
 * bodies the working copy, the buckets and open releases name, budgeted and resumable from the
 * cursor in `gc_moves`; a second pass finds them there; a dry run writes nothing; no global body
 * is ever deleted. Called by `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { NotFoundError } from "./errors.ts";
import { type MoveBodiesResult, moveBodies } from "./gc/move-bodies.ts";
import type { GcBudget } from "./gc/state.ts";
import { globalBodyKey, nodeBodyKey, nodeBodyPrefix } from "./node-bodies.ts";
import { ReleaseService } from "./releases.ts";
import { seedStarterSite } from "./seed.ts";
import { racingDriver, type SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
/** Two hashes a run (three blob calls each), plenty of statements: several runs a pass. */
const SMALL: GcBudget = { objects: 6, ms: 60_000, statements: 50, roots: 0 };
const ROOMY: GcBudget = { objects: 10_000, ms: 60_000, statements: 200, roots: 0 };
const hex = (c: string) => c.repeat(64);

/** Counts blob writes and deletes. */
function counted(blobs: BlobStore): { blobs: BlobStore; puts: string[]; deletes: string[] } {
  const puts: string[] = [];
  const deletes: string[] = [];
  const wrapped = new Proxy(blobs, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      if (prop === "put")
        return (key: string, ...rest: unknown[]) => {
          puts.push(key);
          return (value as (...a: unknown[]) => unknown).call(target, key, ...rest);
        };
      if (prop === "delete" || prop === "deleteMany")
        return (arg: unknown) => {
          deletes.push(String(arg));
          return (value as (a: unknown) => unknown).call(target, arg);
        };
      return value.bind(target);
    },
  });
  return { blobs: wrapped, puts, deletes };
}

export function moveBodiesSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a-B2 cloudhal gc --move-bodies", () => {
    const sql = () => ctx.sql();
    const has = async (key: string) => (await ctx.blobs().head(key)) !== null;

    /**
     * A published site with a page edited after the snapshot, a release pinning one more version
     * of another page that the working copy left again, every body moved to the global key; plus
     * a global body nothing names and a named body that is gone.
     */
    async function oldSite(slug: string) {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Move", slug });
      const live = await store.createSnapshot(site.id, { actor: person, reason: "publish" });
      await store.publish((await store.getSite(site.id)) as Site, live.id);
      const [p1, p2] = await store.listPages(site.id);
      if (!p1 || !p2) throw new Error("the starter site has fewer than two pages");
      await store.updatePage({ ...p1, title: "Working copy" });
      const pinned = await store.updatePage({ ...p2, title: "Pinned" });
      const svc = new ReleaseService({ graph: store, now: () => new Date() });
      await svc.create({ siteId: site.id, set: [p2.id], createdBy: robot });
      await store.updatePage({ ...pinned, title: "After the pin" });
      // The release's target is now named by `release_items` alone.
      const target = await sql().get<{ hash: string }>(
        "SELECT target_hash AS hash FROM release_items WHERE site_id = ? AND node_id = ?",
        [site.id, p2.id],
      );
      // The live set, as the sweep's body step sees it.
      const named = new Set(
        (
          await sql().all<{ hash: string }>(
            `SELECT hash FROM nodes WHERE site_id = ?
UNION SELECT json_extract(e.value, '$[3]') FROM snapshot_buckets b, json_each(b.body, '$.refs') e WHERE b.site_id = ?`,
            [site.id, site.id],
          )
        ).map((r) => r.hash),
      );
      named.add(target?.hash ?? "");
      // Every body to the global key (the working copy's never were written: write them there).
      for (const key of await ctx.blobs().list(nodeBodyPrefix(site.id))) {
        const hash = key.slice(nodeBodyPrefix(site.id).length, -".json".length);
        await ctx.blobs().put(globalBodyKey(hash), (await ctx.blobs().get(key)) as Uint8Array);
        await ctx.blobs().delete(key);
      }
      const rows = await sql().all<{ hash: string; body: string }>(
        "SELECT hash, body FROM nodes WHERE site_id = ?",
        [site.id],
      );
      for (const r of rows)
        if (!(await has(globalBodyKey(r.hash))))
          await ctx.blobs().put(globalBodyKey(r.hash), new TextEncoder().encode(r.body));
      // One named body is lost entirely; one global body no one names.
      const lost = rows.find((r) => r.hash !== target?.hash)?.hash as string;
      await ctx.blobs().delete(globalBodyKey(lost));
      const stray = hex("e");
      await ctx.blobs().put(globalBodyKey(stray), new TextEncoder().encode("{}"));
      return { site, named, lost, stray, target: target?.hash as string };
    }

    async function pass(siteId: string, o: { budget: GcBudget; blobs?: BlobStore }) {
      const runs: MoveBodiesResult[] = [];
      for (let i = 0; i < 200; i++) {
        const r = await moveBodies({
          sql: sql(),
          blobs: o.blobs ?? ctx.blobs(),
          siteId,
          budget: o.budget,
        });
        runs.push(r);
        if (!r.more) return runs;
      }
      throw new Error("the pass did not finish");
    }

    it("copies exactly the named bodies the site key lacks, over several runs; never deletes", async () => {
      const { site, named, lost, stray, target } = await oldSite("move-all");
      expect(named.size).toBeGreaterThan(4);
      const c = counted(ctx.blobs());
      const runs = await pass(site.id, { budget: SMALL, blobs: c.blobs });
      expect(runs.length).toBeGreaterThan(2);
      // Each run saved its cursor and the pass's counts; the last one finished the pass.
      const last = runs.at(-1) as MoveBodiesResult;
      expect(last.pass).toEqual({ copied: named.size - 1, present: 0, missing: 1 });
      expect(runs.reduce((n, r) => n + r.run.copied, 0)).toBe(named.size - 1);
      const state = await sql().get<{ cursor: string; copied: number; finished_at: string | null }>(
        "SELECT cursor, copied, finished_at FROM gc_moves WHERE site_id = ?",
        [site.id],
      );
      expect(state?.copied).toBe(named.size - 1);
      expect(state?.finished_at).not.toBeNull();
      expect(state?.cursor).toBe([...named].sort().at(-1));
      for (const hash of named) {
        expect(await has(nodeBodyKey(site.id, hash))).toBe(hash !== lost);
        if (hash !== lost) expect(await has(globalBodyKey(hash))).toBe(true);
      }
      expect(await has(nodeBodyKey(site.id, target))).toBe(true);
      expect(await has(nodeBodyKey(site.id, stray))).toBe(false);
      expect(await has(globalBodyKey(stray))).toBe(true);
      expect(c.deletes).toEqual([]);
      expect(c.puts.every((k) => k.startsWith(nodeBodyPrefix(site.id)))).toBe(true);
      // The copies read like the originals.
      const one = [...named].find((h) => h !== lost) as string;
      expect(await ctx.blobs().get(nodeBodyKey(site.id, one))).toEqual(
        await ctx.blobs().get(globalBodyKey(one)),
      );
    });

    it("is idempotent: a second pass finds every body there and writes nothing", async () => {
      const { site, named } = await oldSite("move-twice");
      await pass(site.id, { budget: ROOMY });
      const c = counted(ctx.blobs());
      const again = await pass(site.id, { budget: ROOMY, blobs: c.blobs });
      expect(again).toHaveLength(1);
      expect(again[0]?.pass).toEqual({ copied: 0, present: named.size - 1, missing: 1 });
      expect(c.puts).toEqual([]);
    });

    it("resumes a stopped pass from its cursor", async () => {
      const { site, named } = await oldSite("move-resume");
      const first = await moveBodies({
        sql: sql(),
        blobs: ctx.blobs(),
        siteId: site.id,
        budget: SMALL,
      });
      expect(first.more).toBe(true);
      expect(first.cursor).not.toBeNull();
      const saved = await sql().get<{ cursor: string }>(
        "SELECT cursor FROM gc_moves WHERE site_id = ?",
        [site.id],
      );
      expect(saved?.cursor).toBe(first.cursor);
      // A later run (another process) goes on after the cursor: nothing is counted twice.
      const rest = await pass(site.id, { budget: ROOMY });
      expect(rest).toHaveLength(1);
      const sum = (c: MoveBodiesResult["run"]) => c.copied + c.missing + c.present;
      const last = rest[0] as MoveBodiesResult;
      expect(sum(last.run)).toBe(named.size - sum(first.run));
      expect(last.pass.copied + last.pass.missing).toBe(named.size);
    });

    it("a run that loses the cursor to another stops and reports the saved pass", async () => {
      const { site } = await oldSite("move-race");
      await moveBodies({ sql: sql(), blobs: ctx.blobs(), siteId: site.id, budget: SMALL });
      const racing = racingDriver(
        sql(),
        async () => {
          await sql().run("UPDATE gc_moves SET cursor = ?, copied = 99 WHERE site_id = ?", [
            hex("d"),
            site.id,
          ]);
        },
        (q) => q.startsWith("UPDATE gc_moves"),
      );
      const r = await moveBodies({
        sql: racing,
        blobs: ctx.blobs(),
        siteId: site.id,
        budget: SMALL,
      });
      expect(r.more).toBe(true);
      expect(r.pass.copied).toBe(99);
      const saved = await sql().get<{ cursor: string }>(
        "SELECT cursor FROM gc_moves WHERE site_id = ?",
        [site.id],
      );
      expect(saved?.cursor).toBe(hex("d"));
    });

    it("a dry run writes nothing, neither bodies nor its cursor", async () => {
      const { site, named } = await oldSite("move-dry");
      const before = (await ctx.blobs().list("nodes/")).sort();
      const c = counted(ctx.blobs());
      let from: string | undefined;
      let copied = 0;
      let missing = 0;
      for (let i = 0; i < 200; i++) {
        const r = await moveBodies({
          sql: sql(),
          blobs: c.blobs,
          siteId: site.id,
          budget: SMALL,
          dryRun: true,
          ...(from ? { from } : {}),
        });
        expect(r.dryRun).toBe(true);
        copied += r.run.copied;
        missing += r.run.missing;
        if (!r.more) break;
        from = r.cursor ?? undefined;
      }
      expect({ copied, missing }).toEqual({ copied: named.size - 1, missing: 1 });
      expect(c.puts).toEqual([]);
      expect(c.deletes).toEqual([]);
      expect((await ctx.blobs().list("nodes/")).sort()).toEqual(before);
      expect(
        await sql().get("SELECT 1 AS x FROM gc_moves WHERE site_id = ?", [site.id]),
      ).toBeFalsy();
    });

    it("refuses an unknown site and a bad dry-run cursor", async () => {
      await expect(
        moveBodies({ sql: sql(), blobs: ctx.blobs(), siteId: "site_nothere0001" }),
      ).rejects.toBeInstanceOf(NotFoundError);
      const site = await seedStarterSite(ctx.store(), { name: "Move", slug: "move-bad" });
      await expect(
        moveBodies({ sql: sql(), blobs: ctx.blobs(), siteId: site.id, dryRun: true, from: "x" }),
      ).rejects.toThrow(/from/);
    });
  });
}
