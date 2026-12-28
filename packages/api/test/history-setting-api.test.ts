/** RFC-0059 §4.4 over REST: `Site.history` is changed by people holding `site:settings` only. */
import {
  PEOPLE_ONLY_OWNERSHIP,
  type Principal,
  type Role,
  roleScopes,
} from "@cloudhal/agent-runtime";
import type { Site } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { StaffService } from "../src/auth.ts";

const HISTORY = { squash: { after: "P30D" } };

function person(role: Role): Principal {
  const id = `user_${role.padEnd(12, "0").slice(0, 12)}`;
  return {
    actor: { kind: "human", id, name: role },
    scopes: roleScopes(role),
    person: { id, userId: `u-${role}`, role, name: role },
  };
}

describe("PUT /api/sites/:siteId with history", () => {
  let store: SiteGraphStore;
  let app: ReturnType<typeof createApi>;
  let siteId: string;

  beforeEach(async () => {
    store = new SiteGraphStore({
      sql: await BetterSqlite3Driver.open(":memory:"),
      blobs: new MemoryBlobStore(),
    });
    await store.init();
    siteId = (await seedStarterSite(store, { name: "History", slug: "history" })).id;
    app = createApi({
      store,
      staff: { ownership: PEOPLE_ONLY_OWNERSHIP } as unknown as StaffService,
      resolvePrincipal: async (c) => {
        const who = c.req.header("x-test-user");
        // REST answers people only: an agent is refused before the route, whatever it holds.
        if (who === "agent")
          return { actor: { kind: "agent", id: "agent_history001" }, scopes: ["*"] };
        return who ? person(who as Role) : undefined;
      },
    });
  });

  const site = async () => (await store.getSite(siteId)) as Site;
  const put = (who: string, path: string, body: unknown) =>
    app.request(`/api/sites/${siteId}${path}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-test-user": who },
      body: JSON.stringify(body),
    });

  it("an Administrator turns it on and off; an Editor and an agent are refused", async () => {
    const res = await put("administrator", "", { ...(await site()), history: HISTORY });
    expect(res.status).toBe(200);
    expect((await site()).history).toEqual(HISTORY);
    expect((await put("editor", "", { ...(await site()), history: {} })).status).toBe(403);
    const agent = await put("agent", "", { ...(await site()), history: {} });
    expect(agent.status).toBe(403);
    expect(await agent.json()).toMatchObject({ error: "forbidden" });
    const { history: _, ...off } = await site();
    expect((await put("administrator", "", off)).status).toBe(200);
    expect((await site()).history).toBeUndefined();
  });

  it("other site writes leave it alone, and a malformed one is a validation error", async () => {
    await put("administrator", "", { ...(await site()), history: HISTORY });
    const { rev } = await site();
    expect((await put("administrator", "/design", { rev, markdown: "Calm." })).status).toBe(200);
    expect((await site()).history).toEqual(HISTORY);
    const bad = { ...(await site()), history: { squash: { after: "P0D" } } };
    const res = await put("administrator", "", bad);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "validation" });
  });
});
