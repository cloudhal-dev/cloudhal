/** RFC-0034 §2–3: `cloudhal site list|create|delete` behind the deployment token. */
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const first = await seedStarterSite(store, { name: "English", slug: "english" });
  const app = createApi({ store, admin: { deployToken: TOKEN, storage: { sql, blobs } } });
  const call = (method: string, path: string, body?: unknown, token = TOKEN) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { store, blobs, first, call };
}

describe("admin sites endpoints", () => {
  it("creates a site in the same installation, lists it, and deletes it on confirmation", async () => {
    const { store, first, call } = await setup();
    const refused = await call("GET", "/api/admin/sites", undefined, "nope");
    expect(refused.status).toBe(401);
    // The CLI prints the answer's first 300 characters: why, and where the right token is (#997).
    const said = await refused.text();
    expect(said.length).toBeLessThanOrEqual(300);
    expect(said).toMatch(/not the one this deployment has.*secrets\.json.*Workers Builds/);
    expect(
      (await call("POST", "/api/admin/sites", { name: "Bad", slug: "Not A Slug" })).status,
    ).toBe(400);
    expect((await call("POST", "/api/admin/sites", { name: "Dup", slug: "english" })).status).toBe(
      409,
    );
    expect(
      (
        await call("POST", "/api/admin/sites", {
          name: "X",
          slug: "x",
          projectId: "proj_missing0001",
        })
      ).status,
    ).toBe(404);

    const res = await call("POST", "/api/admin/sites", {
      name: "Türkçe",
      slug: "turkce",
      locale: "tr",
      projectId: first.projectId,
    });
    expect(res.status).toBe(201);
    const { site } = (await res.json()) as { site: { id: string; projectId: string } };
    expect(site.projectId).toBe(first.projectId);
    expect((await store.getSite(site.id))?.defaultLocale).toBe("tr");
    expect((await store.listPages(site.id)).length).toBe(2);
    expect((await store.getSite(site.id))?.publishedSnapshotId).toBeUndefined();

    const listed = (await (await call("GET", "/api/admin/sites")).json()) as {
      sites: { id: string; slug: string; hosts: string[]; conflicts: string[] }[];
    };
    expect(listed.sites.map((s) => s.slug).sort()).toEqual(["english", "turkce"]);

    expect((await call("DELETE", `/api/admin/sites/${site.id}`, { confirm: "nope" })).status).toBe(
      400,
    );
    const del = await call("DELETE", `/api/admin/sites/${site.id}`, { confirm: "turkce" });
    expect(del.status).toBe(200);
    expect(await store.getSite(site.id)).toBeUndefined();
    expect((await store.getProject(first.projectId))?.siteIds).toEqual([first.id]);

    // The last site stays: an installation without sites would serve nothing.
    expect(
      (await call("DELETE", `/api/admin/sites/${first.id}`, { confirm: "english" })).status,
    ).toBe(409);
  });
});

describe("admin site deletion in parts (RFC-0059 3a-D)", () => {
  it("answers 202 with more while objects remain, touching no row, then deletes the site", async () => {
    const { store, blobs, call } = await setup();
    const site = await seedStarterSite(store, { name: "Big", slug: "big" });
    for (let i = 0; i < 5001; i++)
      await blobs.put(`media/${site.id}/${String(i).padStart(64, "0")}`, new Uint8Array([1]));
    const first = await call("DELETE", `/api/admin/sites/${site.id}`, { confirm: "big" });
    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ siteId: site.id, rows: 0, more: true });
    expect(await store.getSite(site.id)).toBeDefined();
    const second = await call("DELETE", `/api/admin/sites/${site.id}`, { confirm: "big" });
    expect(second.status).toBe(200);
    expect(await store.getSite(site.id)).toBeUndefined();
    expect(await blobs.list(`media/${site.id}/`)).toEqual([]);
  });
});

describe("admin site creation with a chosen id (RFC-0047 decision 1)", () => {
  it("creates the site under the operator's id, and refuses a taken or malformed id", async () => {
    const { store, first, call } = await setup();
    const id = "site_SELFHOST0000000001";
    const res = await call("POST", "/api/admin/sites", { name: "Self-host", slug: "self", id });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { site: { id: string } }).site.id).toBe(id);
    expect((await store.getSite(id))?.slug).toBe("self");
    expect((await store.listPages(id)).length).toBe(2);

    const again = await call("POST", "/api/admin/sites", { name: "Again", slug: "again", id });
    expect(again.status).toBe(409);
    expect((await store.getSite(id))?.slug).toBe("self");
    expect(
      (await call("POST", "/api/admin/sites", { name: "Ok", slug: "ok", id: first.id })).status,
    ).toBe(409);

    for (const bad of [
      "page_SELFHOST0000000001",
      "site_short",
      "site_has-dash000",
      42,
      "",
      `site_${"A".repeat(33)}`,
    ])
      expect(
        (await call("POST", "/api/admin/sites", { name: "Bad", slug: "bad", id: bad })).status,
      ).toBe(400);
    expect(
      (
        await call("POST", "/api/admin/sites", {
          name: "Ed",
          slug: "ed",
          id: "site_EDITION000001",
          from: first.id,
        })
      ).status,
    ).toBe(400);
    expect(await store.getSite("site_EDITION000001")).toBeUndefined();
  });
});

describe("admin site-workers endpoints (RFC-0034 §4)", () => {
  it("registers, lists and removes an attached site Worker", async () => {
    const { first, call } = await setup();
    const path = "/api/admin/site-workers/news-site-docs";
    expect(
      (await call("PUT", path, { url: "http://x", theme: "docs", siteIds: [first.id] })).status,
    ).toBe(400);
    expect(
      (
        await call("PUT", path, {
          url: "https://x.workers.dev",
          theme: "docs",
          siteIds: ["site_missing001"],
        })
      ).status,
    ).toBe(400);
    const put = await call("PUT", path, {
      url: "https://news-site-docs.example.workers.dev",
      theme: "docs",
      siteIds: [first.id],
    });
    expect(put.status).toBe(200);
    const listed = (await (await call("GET", "/api/admin/site-workers")).json()) as {
      workers: { name: string; siteIds: string[] }[];
    };
    expect(listed.workers.map((w) => [w.name, w.siteIds])).toEqual([
      ["news-site-docs", [first.id]],
    ]);
    expect(((await (await call("DELETE", path)).json()) as { deleted: boolean }).deleted).toBe(
      true,
    );
  });
});
