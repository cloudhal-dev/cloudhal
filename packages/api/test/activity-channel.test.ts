/** RFC-0061 §4 (#800): the activity routes' `channel=` filter, beside `audit:read` and own rows. */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";

const reader = { kind: "human" as const, id: "user_reader00001", name: "Rae" };
const other = { kind: "human" as const, id: "user_other000001", name: "Oz" };

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const site = await seedStarterSite(store, { name: "Channel Site", slug: "channels" });
  const audit = new AuditLog(sql);
  // `x-scopes: all` holds audit:read; anything else is a member who sees only their own rows.
  const app = createApi({
    store,
    audit,
    resolvePrincipal: async (c): Promise<Principal | undefined> => {
      const scopes = c.req.header("x-scopes");
      if (!scopes) return undefined;
      return {
        actor: reader,
        scopes: scopes === "all" ? ["site:read", "audit:read"] : ["site:read"],
      };
    },
  });
  const row = (actor: typeof reader, tool: string, channel?: "studio" | "rest" | "mcp" | "cli") =>
    audit.record({
      at: new Date().toISOString(),
      actor,
      siteId: site.id,
      tool,
      decision: "allow",
      ...(channel ? { channel } : {}),
    });
  const get = async (path: string, scopes = "all") => {
    const res = await app.request(path, { headers: { "x-scopes": scopes } });
    return { status: res.status, body: (await res.json()) as { items: { tool: string }[] } };
  };
  return { site, audit, row, get };
}

describe("activity: channel=", () => {
  it("lists only the rows of one channel, across pages, keeping the own-rows rule", async () => {
    const { site, row, get } = await setup();
    await row(reader, "older_studio", "studio");
    for (let i = 0; i < 4; i++) await row(other, `mcp_${i}`, "mcp");
    await row(other, "other_studio", "studio");
    await row(reader, "unrecorded");
    const base = `/api/sites/${site.id}/activity`;

    const studio = await get(`${base}?channel=studio&limit=1`);
    expect(studio.status).toBe(200);
    expect(studio.body.items.map((r) => r.tool)).toEqual(["other_studio"]);
    const next = (studio.body as unknown as { nextBefore: number }).nextBefore;
    const page2 = await get(`${base}?channel=studio&limit=1&before=${next}`);
    expect(page2.body.items.map((r) => r.tool)).toEqual(["older_studio"]);
    expect((await get(`${base}?channel=mcp`)).body.items).toHaveLength(4);
    expect((await get(`${base}?channel=cli`)).body.items).toEqual([]);
    expect((await get(base)).body.items).toHaveLength(7);

    // Without audit:read the channel narrows the caller's own rows, never widens them.
    const own = await get(`${base}?channel=studio`, "member");
    expect(own.status).toBe(200);
    expect(own.body.items.map((r) => r.tool)).toEqual(["older_studio"]);
    expect((await get(`${base}?channel=mcp`, "member")).body.items).toEqual([]);
  });

  it("refuses a value outside the enum with 400, on both routes", async () => {
    const { site, get } = await setup();
    for (const bad of ["bogus", "", "Studio", "none"]) {
      const q = `channel=${encodeURIComponent(bad)}`;
      expect((await get(`/api/sites/${site.id}/activity?${q}`)).status).toBe(400);
      expect((await get(`/api/activity?${q}`)).status).toBe(400);
    }
  });

  it("filters the deployment's rows too", async () => {
    const { audit, get } = await setup();
    const at = new Date().toISOString();
    await audit.record({
      at,
      actor: other,
      tool: "member.role",
      decision: "allow",
      channel: "cli",
    });
    await audit.record({
      at,
      actor: other,
      tool: "invite.create",
      decision: "allow",
      channel: "studio",
    });
    const cli = await get("/api/activity?channel=cli");
    expect(cli.status).toBe(200);
    expect(cli.body.items.map((r) => r.tool)).toEqual(["member.role"]);
  });
});
