/**
 * RFC-0059 3a (#840): two body holders #787's trace found outside the sweep's live set. A finished
 * release's items hold their target and base until the release is pruned, and a long import checks
 * the bodies it found held again before its first batch. Called by `describeSiteGraphStore`, so it
 * runs on better-sqlite3 and Miniflare D1 with memory blobs, and on Durable Object SQLite.
 */
import type { Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { GcInProgressError } from "./errors.ts";
import { IMPORT_RECHECK_AFTER_MS, recheckHeldBodies } from "./gc/import-recheck.ts";
import { parseGcModes } from "./gc/mode.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { seedStarterSite } from "./seed.ts";
import { agedBlobs } from "./testing-gc.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const HOUR = 3_600_000;
const hex = (c: string) => c.repeat(64);
const later = (ms: number) => new Date(Date.now() + ms);

export function gcHoldersSuite(ctx: SuiteContext): void {
  describe("RFC-0059 3a body holders (#840)", () => {
    const setup = (slug: string): Promise<Site> =>
      seedStarterSite(ctx.store(), { name: "Holders", slug });
    const has = async (key: string) => ((await ctx.blobs().head(key)) ?? null) !== null;

    /** A release in `state` with one item naming `target` and `base`, as rows. */
    async function release(
      siteId: string,
      state: string,
      hashes: { target: string; base: string },
    ) {
      const id = `rel_${state}${siteId.slice(-6)}`;
      const at = new Date().toISOString();
      await ctx.sql().batch([
        {
          sql: `INSERT INTO releases (id, site_id, state, hash, created_by, rev, created_at, updated_at)
VALUES (?, ?, ?, ?, 'user_01HZX8K3Q9CD', 1, ?, ?)`,
          params: [id, siteId, state, hex("0"), at, at],
        },
        {
          sql: `INSERT INTO release_items (release_id, site_id, node_id, op, node_kind, target_rev, target_hash, base_rev, base_hash, deps, held)
VALUES (?, ?, 'entry_01HZX8K3Q9CD', 'update', 'entry', 2, ?, 1, ?, '[]', 0)`,
          params: [id, siteId, hashes.target, hashes.base],
        },
      ]);
    }

    it("a finished release's target and base stay; a body nothing names goes", async () => {
      const site = await setup("holders-release");
      const keys = {
        canceledTarget: nodeBodyKey(site.id, hex("a")),
        canceledBase: nodeBodyKey(site.id, hex("b")),
        publishedBase: nodeBodyKey(site.id, hex("c")),
        failedTarget: nodeBodyKey(site.id, hex("d")),
        orphan: nodeBodyKey(site.id, hex("e")),
      };
      for (const key of Object.values(keys))
        await ctx.blobs().put(key, new TextEncoder().encode("{}"));
      await release(site.id, "canceled", { target: hex("a"), base: hex("b") });
      await release(site.id, "published", { target: hex("f"), base: hex("c") });
      await release(site.id, "failed", { target: hex("d"), base: hex("9") });

      const r = await runGc({
        sql: ctx.sql(),
        blobs: agedBlobs(ctx.blobs()),
        modes: parseGcModes("off,bodies:on"),
        budget: GC_BUDGETS.paid,
        now: later(25 * HOUR),
        siteId: site.id,
      });
      expect(r.report?.steps.bodies).toMatchObject({ deleted: 1 });
      expect(await has(keys.orphan)).toBe(false);
      for (const key of [
        keys.canceledTarget,
        keys.canceledBase,
        keys.publishedBase,
        keys.failedTarget,
      ])
        expect(await has(key)).toBe(true);
    });

    it("an import checks its held bodies again only after a long upload, and refuses when one is gone", async () => {
      const site = await setup("holders-import");
      const kept = hex("1");
      const gone = hex("2");
      await ctx.blobs().put(nodeBodyKey(site.id, kept), new TextEncoder().encode("{}"));
      const plannedAt = Date.now();
      const soon = { plannedAt, now: plannedAt + IMPORT_RECHECK_AFTER_MS - 1 };
      const late = { plannedAt, now: plannedAt + IMPORT_RECHECK_AFTER_MS };

      // Within the margin nothing is read, so even a missing body passes.
      await expect(
        recheckHeldBodies(ctx.blobs(), site.id, [kept, gone], soon),
      ).resolves.toBeUndefined();
      // After it, a held body still there passes, and one gone answers gc_in_progress.
      await expect(recheckHeldBodies(ctx.blobs(), site.id, [kept], late)).resolves.toBeUndefined();
      const e = await recheckHeldBodies(ctx.blobs(), site.id, [kept, gone], late).catch((x) => x);
      expect(e).toBeInstanceOf(GcInProgressError);
      expect((e as GcInProgressError).code).toBe("gc_in_progress");
    });
  });
}
