/** RFC-0059 §4.4: agents cannot change `Site.history`, and their other site edits leave it alone. */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import type { Site } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_history001", name: "Agent" };
const HISTORY = { squash: { after: "P30D" } };

describe("Site.history and the MCP tools", () => {
  let ctx: ToolContext;
  let store: SiteGraphStore;
  let siteId: string;
  let policy: PolicyEngine;
  let audit: AuditLog;
  const site = async () => (await store.getSite(siteId)) as Site;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    siteId = (await seedStarterSite(store, { name: "History", slug: "history" })).id;
    await store.updateSite({ ...(await site()), history: HISTORY }, { history: "set" });
    policy = new PolicyEngine(toolPolicies(tools));
    audit = new AuditLog(sql);
    ctx = { store, principal: { actor: agent, scopes: ["*"], mode: "edits" } };
  });

  const run = (name: string, args: Record<string, unknown>) =>
    runTool(byName[name] as (typeof tools)[number], args, ctx, { policy, audit, confirmed: true });

  it("site and page tools keep the setting", async () => {
    await run("set_design", { siteId, rev: (await site()).rev, markdown: "Calm." });
    await run("create_page", { siteId, path: "/new", title: "New", sections: [] });
    const now = await site();
    expect(now.design?.markdown).toBe("Calm.");
    expect(now.history).toEqual(HISTORY);
  });

  it("no tool takes the field: one that carried it would be refused by the store", async () => {
    const takes = tools.filter((t) => JSON.stringify(t.inputSchema).includes('"squash"'));
    expect(takes.map((t) => t.name)).toEqual([]);
    await expect(ctx.store.updateSite({ ...(await site()), history: {} })).rejects.toMatchObject({
      code: "missing_scope",
      details: { scope: "site:settings" },
    });
  });
});
