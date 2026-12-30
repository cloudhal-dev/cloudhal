/**
 * RFC-0063 §2 (#979): `/api/admin/sites/:siteId/export`, and the refusal of a bundle that cannot
 * fit one request on Cloudflare. What the pages hold is core-ts's test (`export-pages.test.ts`).
 */
import type { Page } from "@cloudhal/core-contracts";
import {
  type BundleLimits,
  bundleOverLimit,
  CLOUDFLARE_LIMITS,
  exportSite,
  SiteGraphStore,
  seedStarterSite,
  sitePages,
} from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const human = { kind: "human" as const, id: "user_export00001", name: "Halil" };
const pageLimits = { bytes: 5_000, rows: 4, refs: 5 };

async function world(admin: { bundleLimits?: BundleLimits } = {}) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const storage = { sql, blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(storage);
  await store.init();
  const make = async (slug: string) => {
    const site = await seedStarterSite(store, { name: slug, slug });
    for (let i = 0; i < 5; i++) {
      const page = (await store.listPages(site.id))[0] as Page;
      await store.updatePage({ ...page, title: `${slug} ${i}` });
      await store.createSnapshot(site.id, { actor: human, reason: "manual" });
    }
    return site.id;
  };
  const app = createApi({
    store,
    admin: { deployToken: TOKEN, storage, pageLimits, ...admin },
  });
  const call = (path: string, body?: unknown, token = TOKEN) =>
    app.request(`/api/admin/sites/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  return { storage, store, make, app, call };
}

const ROUTES = [
  ["export"],
  ["export/nodes"],
  ["export/nodes?refs=1"],
  ["export/snapshots"],
  ["export/objects", { bodies: [] }],
  ["export/ledger"],
] as const;

describe("a site's export in pages (RFC-0063 §2)", () => {
  it("needs the deployment token and a site, and is never cached", async () => {
    const { make, call } = await world();
    const siteId = await make("mine");
    for (const [path, body] of ROUTES) {
      expect((await call(`${siteId}/${path}`, body, "")).status, path).toBe(401);
      expect((await call(`${siteId}/${path}`, body, `${TOKEN}x`)).status, path).toBe(401);
      expect((await call(`site_nothere00001/${path}`, body)).status, path).toBe(404);
      const res = await call(`${siteId}/${path}`, body);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("cache-control"), path).toBe("no-store");
      expect(await res.json(), path).toMatchObject({ at: expect.any(String), lastImport: null });
    }
  });

  it("answers core-ts's pages, one after the other", async () => {
    const { storage, make, call } = await world();
    const siteId = await make("mine");
    const pages = sitePages(storage, siteId, { limits: pageLimits });
    const rest = <T extends { at: string }>({ at: _, ...page }: T) => page;
    const json = async (path: string, body?: unknown) =>
      rest((await (await call(`${siteId}/${path}`, body)).json()) as { at: string; next?: string });
    expect(await json("export")).toEqual(rest(await pages.head()));
    for (const [path, read] of [
      ["export/nodes?", pages.nodes],
      ["export/nodes?refs=1&", pages.refs],
      ["export/snapshots?", pages.snapshots],
    ] as const) {
      const first = await json(path);
      expect(first, path).toEqual(rest(await read({})));
      const after = first.next as string;
      expect(after, path).toEqual(expect.any(String));
      expect(await json(`${path}after=${encodeURIComponent(after)}&limit=1`), path).toEqual(
        rest(await read({ after, limit: 1 })),
      );
    }
    const bundle = await exportSite(storage, siteId, { format: "cloudhal.site-bundle@2" });
    const want = {
      buckets: Object.keys(bundle.buckets).slice(0, 2),
      bodies: Object.keys(bundle.blobs).slice(0, 2),
    };
    const found = (await json("export/objects", want)) as unknown as {
      bodies: { hash: string; body: string }[];
    };
    expect(found).toEqual(rest(await pages.objects(want)));
    for (const { hash, body } of found.bodies) expect(body).toBe(bundle.blobs[hash]);
  });

  it("refuses what asks for no page", async () => {
    const { make, call } = await world();
    const siteId = await make("mine");
    for (const path of [
      "export/nodes?after=x",
      "export/nodes?limit=0",
      "export/nodes?limit=",
      "export/nodes?refs=1&limit=many",
      "export/snapshots?after=%5B%22a%22%5D",
      "export/ledger?after=%7B%7D",
    ])
      expect((await call(`${siteId}/${path}`)).status, path).toBe(400);
    const hash = "a".repeat(64);
    for (const body of [
      "{",
      "",
      { bodies: hash },
      { bodies: [hash.toUpperCase()] },
      { buckets: [`${hash}/..`] },
      { buckets: [1] },
      { bodies: Array.from({ length: 5 }, (_, i) => String(i).padStart(64, "0")) },
      `{"bodies":["${"a".repeat(300 * 1024)}"]}`,
    ])
      expect((await call(`${siteId}/export/objects`, body)).status).toBe(400);
  });

  it("another site's hashes and cursors answer nothing of it", async () => {
    const { storage, store, make, call } = await world();
    const [mine, other] = [await make("mine"), await make("other")];
    const bundle = await exportSite(storage, other, { format: "cloudhal.site-bundle@2" });
    const bodies = Object.keys(bundle.blobs).slice(0, 4);
    for (const hash of bodies)
      await storage.blobs.put(`nodes/${hash}.json`, new TextEncoder().encode(bundle.blobs[hash]));
    const ask = async (siteId: string, want: object) =>
      (await (await call(`${siteId}/export/objects`, want)).json()) as Record<string, unknown>;
    expect(await ask(mine, { bodies })).toMatchObject({ bodies: [], missing: { bodies } });
    expect(((await ask(other, { bodies })).bodies as unknown[]).length).toBeGreaterThan(0);
    const cursor = (
      (await (await call(`${other}/export/nodes?limit=1`)).json()) as { next: string }
    ).next;
    const text = await (
      await call(`${mine}/export/nodes?after=${encodeURIComponent(cursor)}`)
    ).text();
    for (const page of await store.listPages(other)) expect(text).not.toContain(page.id);
    expect(text).not.toContain(other);
  });
});

describe("a bundle that cannot fit one request (RFC-0063)", () => {
  const bundleOf = async (bundleLimits?: BundleLimits, format = "2") => {
    const { make, call } = await world(bundleLimits ? { bundleLimits } : {});
    return call(`${await make("mine")}/bundle?format=cloudhal.site-bundle@${format}`);
  };

  it("is refused with the CLI to install, and only with limits and over one", async () => {
    // Without limits (Node, self-host) nothing is refused, and with Cloudflare's no small site is.
    expect((await bundleOf()).status).toBe(200);
    expect((await bundleOf(CLOUDFLARE_LIMITS)).status).toBe(200);
    const under = { resultBytes: 1e9, calls: 1e9, memoryBytes: 1e9 };
    for (const [limits, reason] of [
      [{ ...under, resultBytes: 100 }, "of nodes"],
      [{ ...under, calls: 5 }, "nodes in one snapshot"],
      [{ ...under, memoryBytes: 1_000 }, "of nodes and history"],
    ] as const) {
      const res = await bundleOf(limits);
      expect(res.status, reason).toBe(413);
      const text = await res.text();
      const body = JSON.parse(text) as { error: string; message: string };
      expect(body.error).toBe("site_too_large");
      expect(body.message).toContain(reason);
      expect(body.message).toContain("Install @cloudhal/cli 0.20.0 or later");
      // What a CLI from before the pages prints of it: its first 300 characters.
      expect(text.length).toBeLessThan(300);
    }
  });

  it("counts less than the bundle takes, in both formats and for every kind of row", async () => {
    const { storage, store, make } = await world();
    const siteId = await make("mine");
    const none = { resultBytes: 1e9, calls: 1e9 };
    /** The largest memory limit that is still refused. */
    const counted = async (format: "cloudhal.site-bundle@1" | "cloudhal.site-bundle@2") => {
      let [low, high] = [0, 1e8];
      while (high - low > 1) {
        const memoryBytes = Math.floor((low + high) / 2);
        if (await bundleOverLimit(storage.sql, siteId, format, { ...none, memoryBytes }))
          low = memoryBytes;
        else high = memoryBytes;
      }
      return low;
    };
    const check = async () => {
      for (const format of ["cloudhal.site-bundle@1", "cloudhal.site-bundle@2"] as const) {
        const bundle = await exportSite(storage, siteId, { format });
        // The rows and bodies, and the text made of them, at a byte a character: all ASCII here.
        const strings = [
          ...bundle.nodes.map((n) => n.body),
          ...bundle.snapshots.map((s) => s.body),
          ...Object.values(bundle.blobs),
        ].reduce((n, s) => n + s.length, 0);
        expect(await counted(format), format).toBeLessThan(strings + JSON.stringify(bundle).length);
        expect(await counted(format), format).toBeGreaterThan(strings / 2);
      }
    };
    await check();
    // Rows from before trees, and from between: a list inline is counted once.
    const ids = await storage.sql.all<{ id: string }>(
      "SELECT id FROM snapshots ORDER BY created_at",
    );
    for (const [i, { id }] of ids.entries()) {
      const body = JSON.stringify(await store.getSnapshot(id));
      await storage.sql.run("UPDATE snapshots SET body = ? WHERE id = ?", [body, id]);
      if (i > 0)
        await storage.sql.run(
          "UPDATE snapshots SET root = NULL, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
          [id],
        );
    }
    await check();
  });
});
