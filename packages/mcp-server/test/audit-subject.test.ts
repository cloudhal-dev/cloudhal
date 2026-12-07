/** RFC-0058 phase A: a tool call's audit rows name the channel and, where the call names it, the node. */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { auditSubject, createdNode, nodeOfArgs } from "../src/audit-subject.ts";
import type { RunContext } from "../src/schedules.ts";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

describe("auditSubject", () => {
  it("reads the node from arguments that name one kind", () => {
    expect(nodeOfArgs("update_entry", { siteId: "s", entryId: "ent_1" })).toEqual({
      kind: "entry",
      id: "ent_1",
    });
    expect(nodeOfArgs("edit_body", { pageId: "pg_1", sectionId: "sec_1" })).toEqual({
      kind: "page",
      id: "pg_1",
    });
    expect(nodeOfArgs("rename_term", { termId: "term_1" })).toEqual({ kind: "term", id: "term_1" });
    expect(nodeOfArgs("set_design", { siteId: "site_1" })).toEqual({ kind: "site", id: "site_1" });
    // `nodeId` names an entry or a page: no guess
    expect(nodeOfArgs("save_translation", { nodeId: "ent_1" })).toBeUndefined();
    expect(nodeOfArgs("list_pages", { siteId: "site_1" })).toBeUndefined();
  });

  it("says mcp, or schedule inside an automation run, with the run and release", () => {
    expect(auditSubject("get_page", { pageId: "pg_1" }, undefined)).toEqual({
      channel: "mcp",
      node: { kind: "page", id: "pg_1" },
    });
    const run = { run: { id: "run_1" }, automation: { id: "auto_1" } } as unknown as RunContext;
    expect(auditSubject("schedule_release", { releaseId: "rel_1" }, run)).toEqual({
      channel: "schedule",
      runId: "run_1",
      automationId: "auto_1",
      releaseId: "rel_1",
    });
  });

  it("names the node a create made", () => {
    expect(createdNode("create_entry", { entry: { id: "ent_9" } })).toEqual({
      node: { kind: "entry", id: "ent_9" },
    });
    expect(createdNode("create_page", { page: { id: "pg_9" } })).toEqual({
      node: { kind: "page", id: "pg_9" },
    });
    expect(createdNode("update_entry", { entry: { id: "ent_9" } })).toBeUndefined();
    expect(createdNode("create_entry", undefined)).toBeUndefined();
  });

  it("runTool fills the columns, and `audit.list` finds the node's rows", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    const siteId = (await seedStarterSite(store, { name: "Audit", slug: "audit" })).id;
    const audit = new AuditLog(sql);
    const ctx: ToolContext = {
      store,
      principal: { actor: { kind: "agent", id: "agent_writer001" }, scopes: ["*"], mode: "edits" },
    };
    const deps = { policy: new PolicyEngine(toolPolicies(tools)), audit, confirmed: true };
    const created = await runTool(
      byName.create_entry as (typeof tools)[number],
      { siteId, slug: "hello", title: "Hello", body: "Hi." },
      ctx,
      deps,
    );
    const id = (created.result as { entry: { id: string } }).entry.id;
    await runTool(byName.get_entry as (typeof tools)[number], { siteId, entryId: id }, ctx, deps);
    const rows = await audit.list({ siteId, node: { kind: "entry", id } });
    expect(rows.map((r) => [r.tool, r.channel, r.node])).toEqual([
      ["get_entry", "mcp", { kind: "entry", id }],
      ["create_entry", "mcp", { kind: "entry", id }],
    ]);
    expect(rows[0]?.seq).toBeUndefined();
    await sql.close();
  });
});
