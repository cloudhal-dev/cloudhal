/**
 * RFC-0059, amendment A3 (#941), over REST: the marks of a request's writes name the person who
 * sent it; the deployment token's writes, a push among them, name the operator.
 */
import type { Actor, Page } from "@cloudhal/core-contracts";
import { exportSite, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { OPERATOR_ACTOR } from "../src/routes/admin.ts";

const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const ada: Actor = { kind: "human", id: "user_marksapi0001", name: "Ada" };
const bob: Actor = { kind: "human", id: "user_marksapi0002", name: "Bob" };

async function world() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Marks", slug: "marks" });
  const app = createApi({
    store,
    resolveActor: async (c) => (c.req.header("x-test-user") === "bob" ? bob : ada),
    admin: { deployToken: TOKEN, storage: { sql, blobs } },
  });
  const send = async (method: string, path: string, body: unknown, headers = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  };
  const author = async (id: string) => {
    const mark = await sql.get<{ actor: string | null }>(
      "SELECT actor FROM site_dirty WHERE site_id = ? AND node_id = ?",
      [site.id, id],
    );
    return mark?.actor ? (JSON.parse(mark.actor) as Actor) : null;
  };
  const about = async () =>
    (await store.listPages(site.id)).find((p) => p.path === "/about") as Page;
  return { app, sql, blobs, site, send, author, about };
}

describe("the author of what a request writes (#941)", () => {
  it("two people at once are told apart", async () => {
    const w = await world();
    const page = await w.about();
    const path = `/api/sites/${w.site.id}/pages/${page.id}`;
    await w.send("PUT", path, { ...page, title: "Ada's" });
    expect(await w.author(page.id)).toEqual(ada);
    const next = await w.about();
    await w.send("PUT", path, { ...next, title: "Bob's" }, { "x-test-user": "bob" });
    expect(await w.author(page.id)).toEqual(bob);
  });

  it("a push names the operator, on the whole-site mark", async () => {
    const w = await world();
    const bundle = await exportSite({ sql: w.sql, blobs: w.blobs }, w.site.id);
    const page = await w.about();
    await w.send("PUT", `/api/sites/${w.site.id}/pages/${page.id}`, { ...page, title: "Newer" });
    await w.send("PUT", `/api/admin/sites/${w.site.id}/bundle?mode=replace`, bundle, {
      authorization: `Bearer ${TOKEN}`,
    });
    expect((await w.about()).title).toBe("About");
    expect(await w.author("*")).toEqual(OPERATOR_ACTOR);
  });

  it("a deploy marks the whole site for an hour, whatever its catalog check says (A7, #942)", async () => {
    const w = await world();
    await w.sql.run("DELETE FROM site_dirty");
    const from = Date.now();
    const res = await w.app.request(`/api/admin/sites/${w.site.id}/catalog/check`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ hash: "0".repeat(64) }),
    });
    expect(res.status).toBe(409);
    const marks = await w.sql.all<{ node_id: string; at: string; actor: null }>(
      "SELECT node_id, at, actor FROM site_dirty",
    );
    expect(marks).toMatchObject([{ node_id: "*", actor: null }]);
    expect(Date.parse(marks[0]?.at ?? "") - from).toBeGreaterThanOrEqual(3_600_000);
  });
});
