/**
 * RFC-0063 §1 (#928): a push whose site is edited between its plan and its write answers 409
 * `site_changed` with the nodes, with `mode=replace` too, and the edit stays.
 */
import type { Page } from "@cloudhal/core-contracts";
import { exportSite, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/app.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";

afterEach(() => vi.restoreAllMocks());

describe("push while someone edits the site", () => {
  it("answers 409 site_changed, keeps the edit, and lands when it is sent again", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Edited", slug: "edited" });
    const bundle = JSON.stringify(await exportSite({ sql, blobs }, site.id));
    const about = async () =>
      (await store.listPages(site.id)).find((p) => p.path === "/about") as Page;
    await store.updatePage({ ...(await about()), title: "Newer than the bundle" });
    const app = createApi({ store, admin: { deployToken: TOKEN, storage: { sql, blobs } } });
    const push = () =>
      app.request(`/api/admin/sites/${site.id}/bundle?mode=replace`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: bundle,
      });
    const batch = sql.batch.bind(sql);
    let edited = false;
    vi.spyOn(sql, "batch").mockImplementation(async (statements) => {
      if (!edited && statements.some((s) => s.sql.startsWith("DELETE FROM nodes WHERE site_id"))) {
        edited = true;
        await store.updatePage({ ...(await about()), title: "Edited meanwhile" });
      }
      return batch(statements);
    });

    const refused = await push();
    const page = await about();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "site_changed",
      message: expect.stringContaining("None of its content was overwritten"),
      details: { siteId: site.id, nodes: [page.id], total: 1 },
    });
    expect(page.title).toBe("Edited meanwhile");

    expect((await push()).status).toBe(200);
    expect((await about()).title).toBe("About");
  });

  it("refuses a bundle over the node limit with 400 and its size", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const app = createApi({ store, admin: { deployToken: TOKEN, storage: { sql, blobs } } });
    const res = await app.request("/api/admin/sites/site_large00001/bundle", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ siteId: "site_large00001", nodes: Array(50_001).fill(0) }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(
      /too many nodes \(50001\); an import takes at most 50000/,
    );
  });
});
