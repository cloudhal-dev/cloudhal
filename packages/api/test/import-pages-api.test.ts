/**
 * RFC-0063 §3 (#986): `/api/admin/sites/:siteId/imports`. What an import checks and writes is
 * core-ts's tests (`import-pages*.test.ts`); here the token, the size of a request, the codes a
 * push reads, releases, live rooms and the edge cache.
 */
import type { Page, Site } from "@cloudhal/core-contracts";
import {
  exportSite,
  type ImportRequests,
  type LiveNodeChange,
  type PublishChange,
  type PushPagesOptions,
  pushPages,
  readNodeBody,
  SiteGraphStore,
  seedStarterSite,
  sitePages,
} from "@cloudhal/core-ts";
import { ReleaseService } from "@cloudhal/core-ts/releases";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const human = { kind: "human" as const, id: "user_import00001", name: "Halil" };
const pageLimits = { bytes: 6_000, rows: 5, refs: 7 };
const MODE = { mode: "bootstrap" };

async function world() {
  const from = await storeOf();
  const told: LiveNodeChange[] = [];
  const published: PublishChange[] = [];
  const to = await storeOf({
    live: {
      nodeChanged: async (change: LiveNodeChange) => {
        told.push(change);
        return [];
      },
    },
    onPublished: async (_: Site, change: PublishChange) => {
      published.push(change);
    },
  });
  const site = await seedStarterSite(from.store, { name: "Mine", slug: "mine" });
  await from.store.createSnapshot(site.id, { actor: human, reason: "manual" });
  const app = createApi({
    store: to.store,
    admin: { deployToken: TOKEN, storage: to, pageLimits },
  });
  const call = (method: string, path: string, body?: unknown, token = TOKEN) =>
    app.request(`/api/admin/sites/${site.id}/imports${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  /** The routes as `cloudhal push` calls them; a refusal throws its answer. */
  const imports = (extra: object = {}): ImportRequests => {
    const ask = async (method: string, path: string, body: unknown) => {
      const res = await call(method, path, body);
      const answer = (await res.json()) as never;
      if (!res.ok) throw Object.assign(new Error("refused"), { status: res.status, answer });
      return answer;
    };
    return {
      start: (mode) => ask("POST", "", { mode, ...extra }),
      missing: (id, query) => ask("POST", `/${id}/missing`, query),
      objects: (id, upload) => ask("PUT", `/${id}/objects`, upload),
      nodes: (id, upload) => ask("PUT", `/${id}/nodes`, upload),
      snapshots: (id, rows) => ask("PUT", `/${id}/snapshots`, rows),
      commit: (id, request) => ask("POST", `/${id}/commit`, { ...request, ...extra }),
    };
  };
  const push = async (o: PushPagesOptions & { imports?: ImportRequests } = {}) => {
    const bundle = await exportSite(from, site.id, {
      format: "cloudhal.site-bundle@2",
      skipBlobs: async () => true,
    });
    const body = async (hash: string) =>
      new TextDecoder().decode((await readNodeBody(from.blobs, site.id, hash)) ?? undefined);
    const pages = (await to.store.getSite(site.id)) ? sitePages(to, site.id) : undefined;
    return pushPages(
      { bundle, body },
      { imports: o.imports ?? imports(), pages },
      { limits: pageLimits, ...o },
    );
  };
  return { from, to, siteId: site.id, app, call, imports, push, told, published };
}

async function storeOf(options: object = {}) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs, ...options });
  await store.init();
  return { sql, blobs, store };
}

const SOME = `/imp_${"0".repeat(32)}`;
const ROUTES = [
  ["POST", "", MODE],
  ["POST", `${SOME}/missing`, {}],
  ["PUT", `${SOME}/objects`, {}],
  ["PUT", `${SOME}/nodes`, { total: 0, nodes: [] }],
  ["PUT", `${SOME}/snapshots`, []],
  ["POST", `${SOME}/commit`, { nodes: 0 }],
] as const;

describe("an import in pages (RFC-0063 §3)", () => {
  it("needs the deployment token on every route, and is never cached", async () => {
    const { call, to } = await world();
    for (const [method, path, body] of ROUTES)
      for (const token of ["", `${TOKEN}x`])
        expect((await call(method, path, body, token)).status, path).toBe(401);
    expect(await to.sql.all("SELECT * FROM site_imports")).toEqual([]);
    const res = await call("POST", "", MODE);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      id: expect.stringMatching(/^imp_[0-9a-f]{32}$/),
      site: null,
    });
    // An import nobody started (or another one's).
    for (const [method, path, body] of ROUTES.slice(1)) {
      const refused = await call(method, path, body);
      expect(refused.status, path).toBe(409);
      expect(await refused.json(), path).toMatchObject({ error: "import_replaced" });
    }
  });

  it("refuses a request that is none, and one that is too large before it is parsed", async () => {
    const { call, imports } = await world();
    const { id } = await imports().start("bootstrap");
    for (const [method, path, body] of [
      ["POST", "", "{"],
      ["POST", "", { mode: "all" }],
      ["POST", "/x/missing", {}],
      ["POST", `/${id}/missing`, ""],
      ["POST", `/${id}/missing`, { bodies: ["x"] }],
      ["PUT", `/${id}/objects`, { buckets: "x" }],
      ["PUT", `/${id}/nodes`, "null"],
      ["PUT", `/${id}/snapshots`, {}],
      ["POST", `/${id}/commit`, {}],
      ["PUT", `/${id}/objects`, `"${"x".repeat(8 * 1024 * 1024)}"`],
    ] as const) {
      const res = await call(method, path, body);
      expect(res.status, `${path} ${String(body).slice(0, 20)}`).toBe(400);
      expect(await res.json()).toMatchObject({ error: "bad_request" });
    }
    expect((await call("GET", `/${id}/missing`)).status).toBe(404);
  });

  it("takes a site, tells its rooms of a change, and purges when the pointer moves", async () => {
    const { from, to, siteId, push, told, published } = await world();
    const [snapshot] = await from.store.listSnapshots(siteId);
    await from.store.publish((await from.store.getSite(siteId)) as Site, snapshot?.id as string);
    expect(await push()).toMatchObject({ nodes: { deleted: 0 }, snapshots: 1 });
    expect(await to.store.currentNodeRefs(siteId)).toEqual(
      await from.store.currentNodeRefs(siteId),
    );
    expect(published).toEqual([{ to: snapshot?.id }]);
    expect(told).toEqual([]);

    const page = (await from.store.listPages(siteId))[0] as Page;
    await from.store.updatePage({ ...page, title: "Edited here" });
    await expect(push()).rejects.toThrow(/different content/);
    await push({ mode: "replace" });
    expect((await to.store.getPage(page.id))?.title).toBe("Edited here");
    expect(told).toMatchObject([{ node: { kind: "page", id: page.id }, via: "import" }]);
    expect(published).toHaveLength(1);
  });

  it("an edit there meanwhile answers 409 site_changed with the node", async () => {
    const { from, to, siteId, push, imports } = await world();
    await push();
    const page = (await from.store.listPages(siteId))[0] as Page;
    await from.store.updatePage({ ...page, title: "Edited here" });
    const api = imports();
    const racing: ImportRequests = {
      ...api,
      commit: async (id, request) => {
        await to.store.updatePage({ ...page, title: "Edited there" });
        return api.commit(id, request);
      },
    };
    const refused = await push({ mode: "replace", imports: racing }).catch((e) => e);
    expect(refused).toMatchObject({
      status: 409,
      answer: { error: "site_changed", details: { nodes: [page.id], total: 1 } },
    });
    expect((await to.store.getPage(page.id))?.title).toBe("Edited there");
  });

  it("more than 10,000 nodes: 409 too_large at the first page, naming the limit", async () => {
    const { call, imports } = await world();
    const { id } = await imports().start("bootstrap");
    const res = await call("PUT", `/${id}/nodes`, { total: 10_001, nodes: [] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "too_large",
      message: expect.stringContaining("at most 10000"),
      details: { nodes: 10_001, limit: 10_000 },
    });
  });

  it("a database that fails for a moment is no bad request", async () => {
    const { to, call, imports } = await world();
    const { id } = await imports().start("bootstrap");
    for (const message of ["Network connection lost.", "D1 DB is overloaded."]) {
      const { batch } = to.sql;
      to.sql.batch = async () => {
        throw new Error(message);
      };
      const res = await call("PUT", `/${id}/objects`, {});
      to.sql.batch = batch;
      expect(res.status, message).toBeGreaterThanOrEqual(500);
    }
    expect((await call("PUT", `/${id}/objects`, {})).status).toBe(200);
  });

  it("a sweep at work answers 409 gc_in_progress", async () => {
    const { to, siteId, call, push } = await world();
    await push();
    await to.sql.run(
      "UPDATE gc_state SET lease_token = 'sweep:x', lease_until = '2099-01-01T00:00:00.000Z' WHERE site_id = ?",
      [siteId],
    );
    const res = await call("POST", "", { mode: "replace" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "conflict",
      details: { code: "gc_in_progress" },
    });
  });

  it("open releases: named before anything is sent and again by the commit, cancelled only there", async () => {
    const { from, to, siteId, push, imports } = await world();
    await push();
    const page = (await from.store.listPages(siteId))[0] as Page;
    await from.store.updatePage({ ...page, title: "Edited here" });
    const releases = new ReleaseService({ graph: to.store });
    const open = async () => {
      const { release } = await releases.create({ siteId, set: [page.id], createdBy: human });
      return release.id;
    };
    const first = await open();
    const pending = {
      status: 409,
      answer: { error: "schedules_pending", details: { releases: [{ id: first }] } },
    };
    expect(await push({ mode: "replace" }).catch((e) => e)).toMatchObject(pending);
    expect(await to.sql.all("SELECT state FROM site_imports")).toEqual([{ state: "committed" }]);

    // Opened after the import started: the commit finds it.
    const { id } = await imports({ cancelSchedules: true }).start("replace");
    expect(id).toMatch(/^imp_/);
    await expect(imports().commit(id, { nodes: 0 })).rejects.toMatchObject(pending);
    expect(await releases.openReleases(siteId)).toHaveLength(1);

    // An import that fails for another reason cancels none.
    const cancelling = imports({ cancelSchedules: true });
    const racing: ImportRequests = {
      ...cancelling,
      commit: async (at, request) => {
        await imports({ cancelSchedules: true }).start("replace");
        return cancelling.commit(at, request);
      },
    };
    expect(await push({ mode: "replace", imports: racing }).catch((e) => e)).toMatchObject({
      answer: { error: "import_replaced" },
    });
    expect(await releases.openReleases(siteId)).toHaveLength(1);

    await push({ mode: "replace", imports: cancelling });
    expect(await releases.openReleases(siteId)).toEqual([]);
    expect((await to.store.getPage(page.id))?.title).toBe("Edited here");
  });
});
