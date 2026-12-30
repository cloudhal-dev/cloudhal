import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { describeExportGrants } from "../src/testing-export-grants.ts";

describeExportGrants("better-sqlite3", {
  async create() {
    const database = new Database(":memory:");
    const sql = new BetterSqlite3Driver(database);
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    return { store, sql, blobs, database };
  },
});

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  const reset = createTableReset();
  describeExportGrants("Cloudflare D1 (Miniflare)", {
    async create() {
      d1 ??= await createMiniflareD1();
      const sql = new D1Driver(d1.db);
      const blobs = new MemoryBlobStore();
      const store = new SiteGraphStore({ sql, blobs });
      await reset(sql, () => store.init());
      return { store, sql, blobs, database: d1.db };
    },
    async dispose() {
      await d1?.dispose();
    },
  });
});

it("offers no copies where there is no Owner to ask (RFC-0064)", async () => {
  const sql = new BetterSqlite3Driver(new Database(":memory:"));
  const storage = { sql, blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(storage);
  await store.init();
  const deployToken = "export-grants-deploy-token-0123456789abc";
  const app = createApi({ store, requireAuth: false, admin: { deployToken, storage } });
  expect(await (await app.request("/api/health")).json()).toEqual({ ok: true });
  for (const path of ["/api/export-grants/redeem", "/api/sites/site_x00001/export-grants"])
    expect((await app.request(path, { method: "POST" })).status, path).toBe(404);
  const res = await app.request("/api/admin/features", {
    headers: { authorization: `Bearer chx_${"a".repeat(43)}` },
  });
  expect(res.status).toBe(401);
});
