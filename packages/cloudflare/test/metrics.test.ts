/** #293: `/api/metrics`, the admin Worker's Prometheus exposition of one instance. */
import { RequestMetrics } from "@cloudhal/core-ts";
import { describe, expect, it } from "vitest";
import { AdminMetrics, area, instrumentAdmin, sameToken, watchedBucket } from "../src/metrics.ts";

const TOKEN = "metrics-token-at-least-32-characters-long";
/** A D1 binding that fails every statement (no scheduler data). */
const brokenDb = {
  prepare: () => ({
    bind() {
      return this;
    },
    first: async () => {
      throw new Error("D1_ERROR: no such table");
    },
    all: async () => {
      throw new Error("D1_ERROR: no such table");
    },
    run: async () => {
      throw new Error("D1_ERROR: no such table");
    },
  }),
} as unknown as D1Database;

const ctx = {} as ExecutionContext;
const call =
  (worker: { fetch: (r: Request, e: never, c: ExecutionContext) => Promise<Response> }) =>
  (path: string, env: Record<string, unknown>, init: RequestInit = {}) =>
    worker.fetch(new Request(`https://studio.example${path}`, init), env as never, ctx);

describe("/api/metrics", () => {
  it("is off without a token, and answers only its holder", async () => {
    const metrics = new AdminMetrics();
    const worker = instrumentAdmin({ fetch: async () => new Response("ok") }, metrics);
    const get = call(worker);
    expect((await get("/api/metrics", { DB: brokenDb })).status).toBe(404);
    const env = { DB: brokenDb, CLOUDHAL_METRICS_TOKEN: TOKEN };
    expect((await get("/api/metrics", env)).status).toBe(401);
    const wrong = await get("/api/metrics", env, { headers: { authorization: "Bearer nope" } });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toContain("Bearer");
    const ok = await get("/api/metrics", env, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("text/plain; version=0.0.4; charset=utf-8");
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(sameToken(TOKEN, TOKEN)).toBe(true);
    expect(sameToken(`${TOKEN}x`, TOKEN)).toBe(false);
  });

  it("counts requests by area and class, publishes by how, store errors, and the site's own", async () => {
    const metrics = new AdminMetrics();
    const worker = instrumentAdmin(
      {
        fetch: async (r: Request) => {
          if (new URL(r.url).pathname === "/api/broken") throw new Error("boom");
          return new Response("ok", { status: r.method === "POST" ? 201 : 200 });
        },
      },
      metrics,
    );
    const go = call(worker);
    await go("/api/sites", {});
    await go(
      "/mcp",
      {},
      {
        method: "POST",
        body: JSON.stringify({ method: "tools/call", params: { name: "publish" } }),
      },
    );
    await go(
      "/api/sites/site_x/snapshots",
      {},
      { method: "POST", body: JSON.stringify({ publish: true }) },
    );
    await go("/api/sites/site_x/snapshots", {}, { method: "POST", body: JSON.stringify({}) });
    await expect(go("/api/broken", {})).rejects.toThrow("boom");
    const site = new RequestMetrics();
    site.record("", 200, 0.02);
    site.record("", 503, 0.002);
    const env = {
      DB: brokenDb,
      CLOUDHAL_METRICS_TOKEN: TOKEN,
      CLOUDHAL_PURGE_TOKEN: "purge",
      SITE: {
        fetch: async (_u: string, init?: RequestInit) =>
          new Headers(init?.headers).get("authorization") === "Bearer purge"
            ? Response.json(site.toJSON())
            : new Response("no", { status: 401 }),
      },
    };
    const text = await (
      await go("/api/metrics", env, { headers: { authorization: `Bearer ${TOKEN}` } })
    ).text();
    expect(text).toContain('cloudhal_http_requests_total{worker="admin",area="api",class="2xx"} 3');
    expect(text).toContain('cloudhal_http_requests_total{worker="admin",area="api",class="5xx"} 1');
    expect(text).toContain('cloudhal_http_requests_total{worker="admin",area="mcp",class="2xx"} 1');
    expect(text).toContain('cloudhal_http_requests_total{worker="site",class="2xx"} 1');
    expect(text).toContain('cloudhal_http_requests_total{worker="site",class="5xx"} 1');
    expect(text).toContain('cloudhal_http_request_duration_seconds_count{worker="site"} 2');
    expect(text).toContain(
      'cloudhal_http_request_duration_seconds_bucket{worker="site",le="0.025"} 2',
    );
    expect(text).toContain('cloudhal_publish_duration_seconds_count{via="api",outcome="ok"} 1');
    expect(text).toContain('cloudhal_publish_duration_seconds_count{via="mcp",outcome="ok"} 1');
    // the scheduler could not be read: no scheduler gauges, and the failure counted
    expect(text).not.toContain("cloudhal_scheduler_healthy");
    expect(text).toMatch(/cloudhal_store_errors_total\{store="d1"\} [1-9]/);
    expect(text).toContain("# TYPE cloudhal_http_request_duration_seconds histogram");
    for (const outcome of ["retries", "unguarded", "merged"])
      expect(text).toContain(`cloudhal_snapshot_contention_total{outcome="${outcome}"} `);
    for (const outcome of ["same", "drift", "skipped", "unreadable", "failed"])
      expect(text).toContain(`cloudhal_snapshot_checks_total{outcome="${outcome}"} `);
    for (const how of ["patched", "asked", "whole_site"])
      expect(text).toContain(`cloudhal_snapshot_reads_total{how="${how}"} `);
    expect(text.endsWith("\n")).toBe(true);
    // the scrape itself is not a request it counts
    expect(text).not.toContain('area="api",class="4xx"');
  });

  it("labels areas from a fixed set and counts failed media operations", async () => {
    expect(
      ["/mcp", "/api/auth/x", "/api/admin/sites", "/api/x", "/.well-known/y", "/login"].map(area),
    ).toEqual(["mcp", "auth", "admin", "api", "oauth", "studio"]);
    const metrics = new AdminMetrics();
    const bucket = watchedBucket(
      {
        get: async () => {
          throw new Error("down");
        },
        head: async () => null,
      } as unknown as R2Bucket,
      metrics,
    );
    expect(await bucket.head("k")).toBeNull();
    await expect(bucket.get("k")).rejects.toThrow("down");
    expect(metrics.text({})).toContain('cloudhal_store_errors_total{store="r2"} 1');
  });
});
