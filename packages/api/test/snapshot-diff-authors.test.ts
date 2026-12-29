/** RFC-0059 A3 over REST (#945): the diff of two snapshots names who made each change. */
import { roleScopes } from "@cloudhal/agent-runtime";
import type { Actor, Page } from "@cloudhal/core-contracts";
import { type AttributedDiff, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const mira: Actor = { kind: "human", id: "user_diffauthor1", name: "Mira" };
const desk: Actor = { kind: "agent", id: "agent_diffauthor1", name: "News desk" };

it("names each change's author, over several snapshots the last one", async () => {
  const store = new SiteGraphStore({
    sql: await BetterSqlite3Driver.open(":memory:"),
    blobs: new MemoryBlobStore(),
  });
  await store.init();
  const { id: siteId } = await seedStarterSite(store, { name: "Diff", slug: "diff" });
  const app = createApi({
    store,
    resolvePrincipal: async () => ({ actor: mira, scopes: roleScopes("administrator") }),
  });
  const get = async (path: string) => {
    const res = await app.request(`/api/sites/${siteId}/snapshots/${path}`);
    expect(res.status).toBe(200);
    return (await res.json()) as AttributedDiff;
  };
  const [home] = (await store.listPages(siteId)) as [Page];
  const edit = async (actor: Actor, title: string) =>
    store.as(actor).updatePage({ ...((await store.getPage(home.id)) as Page), title });
  const snap = () => store.createSnapshot(siteId, { actor: desk, reason: "agentMutation" });

  const first = await snap();
  await edit(mira, "Hers");
  const second = await snap();
  await edit(desk, "Its own");
  const third = await snap();

  const next = await get(`${first.id}/diff/${second.id}?assignments=1&menus=1`);
  expect(next).toMatchObject({ authors: [{ id: home.id, author: mira }], assignments: [] });
  expect((await get(`${first.id}/diff/${third.id}`)).authors).toEqual([
    { id: home.id, author: desk, others: 1 },
  ]);
  // Back in time nobody made these changes.
  expect(await get(`${third.id}/diff/${first.id}`)).not.toHaveProperty("authors");
});
