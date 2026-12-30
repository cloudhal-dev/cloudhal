/**
 * RFC-0059 3a-C (#767): the admin Worker's `gc.sweep` job. Each run stays within the cost it
 * declares (the free plan's budget here), a pass resumes over runs until it is done, and a bad
 * `CLOUDHAL_GC` stops the job loudly without stopping the Worker. On better-sqlite3: the sweep's
 * D1 and do-sqlite behaviour is core-ts' shared suite's (`testing-gc.ts`).
 */
import { CLOUDFLARE_LIMITS, nodeBodyKey, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { adminRoutesDeps } from "../src/admin-routes-deps.ts";
import { adminGcJob } from "../src/gc-job.ts";

const person = { kind: "human" as const, id: "user_gcjob00001", name: "Owner" };

function counting(sql: SqlDriver) {
  const c = { n: 0, sql: undefined as unknown as SqlDriver };
  c.sql = {
    ...sql,
    get: async (q, p) => {
      c.n++;
      return sql.get(q, p);
    },
    all: async (q, p) => {
      c.n++;
      return sql.all(q, p);
    },
    run: async (q, p) => {
      c.n++;
      return sql.run(q, p);
    },
    batch: async (st) => {
      c.n += st.length;
      return sql.batch(st);
    },
  };
  return c;
}

describe("gc.sweep on the admin Worker", () => {
  it("stays within its declared cost on the free plan and finishes the pass over runs", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Job", slug: "job" });
    const snap = await store.createSnapshot(site.id, { actor: person, reason: "manual" });
    const dead = Array.from({ length: 1200 }, (_, i) => i.toString(16).padStart(64, "0"));
    for (const hash of dead)
      await blobs.put(nodeBodyKey(site.id, hash), new Uint8Array([123, 125]));
    const c = counting(sql);
    const log: string[] = [];
    const job = adminGcJob({ CLOUDHAL_GC: "on" }, c.sql, {
      blobs: () => blobs,
      log: (l) => log.push(l),
    });
    let runs = 0;
    let max = 0;
    const later = new Date(Date.now() + 25 * 3_600_000);
    do {
      c.n = 0;
      await job.run({ now: later } as never);
      max = Math.max(max, c.n);
      runs++;
    } while (log.at(-1)?.endsWith("(more next run)") && runs < 20);
    expect(max).toBeLessThanOrEqual(job.cost);
    expect(runs).toBeGreaterThan(1);
    expect(log.at(-1)).toContain("bodies on: ");
    expect(log.at(-1)).not.toContain("more next run");
    // Only the snapshot's own bodies are left (written under the site key since 3a-B2).
    const left = await blobs.listPage?.(`nodes/${site.id}/`);
    const live = [...new Set(snap.nodes.map((n) => nodeBodyKey(site.id, n.hash)))].sort();
    expect(left?.objects.map((o) => o.key).sort()).toEqual(live);
    // With nothing due, a run costs one read.
    c.n = 0;
    await job.run({ now: later } as never);
    expect(c.n).toBe(1);
  });

  it("a bad CLOUDHAL_GC fails every run with the reason and is logged once", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const log: string[] = [];
    const job = adminGcJob({ CLOUDHAL_GC: "bodies:yes" }, sql, {
      blobs: () => new MemoryBlobStore(),
      log: (l) => log.push(l),
    });
    expect(job.name).toBe("gc.sweep");
    await expect(job.run({ now: new Date() } as never)).rejects.toThrow(/unknown mode "yes"/);
    expect(log).toEqual([
      'gc: CLOUDHAL_GC: unknown mode "yes" for bodies (the modes: on, report, off); the sweep is stopped until CLOUDHAL_GC is fixed',
    ]);
  });

  it("hands /api/admin/gc the settings only behind the deployment token", () => {
    const storage = { sql: {} as never, blobs: {} as never };
    expect(adminRoutesDeps({}, storage)).toEqual({});
    expect(
      adminRoutesDeps(
        { CLOUDHAL_DEPLOY_TOKEN: "x".repeat(40), CLOUDHAL_GC: "on", CLOUDHAL_TICK_BUDGET: "paid" },
        storage,
      ),
    ).toEqual({
      admin: {
        deployToken: "x".repeat(40),
        storage,
        gc: { gc: "on", paid: true },
        // RFC-0063: Cloudflare's limits on one bundle.
        bundleLimits: CLOUDFLARE_LIMITS,
      },
    });
    // What the self-host image's config sets.
    const selfHost = { CLOUDHAL_DEPLOY_TOKEN: "x".repeat(40), CLOUDHAL_BUNDLE_LIMIT: "off" };
    expect(adminRoutesDeps(selfHost, storage).admin?.bundleLimits).toBeUndefined();
  });
});
