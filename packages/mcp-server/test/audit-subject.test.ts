/** RFC-0058 phase A: a tool call's audit rows name the channel and, where the call names it, the node. */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  auditSubject,
  createdNode,
  nodeOfArgs,
  resultNode,
  storedNode,
} from "../src/audit-subject.ts";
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

  it("never reads the channel from the arguments (RFC-0061 §3, invariant 2)", () => {
    for (const channel of ["studio", "rest", "cli", "schedule"]) {
      const args = { siteId: "s", channel, clientInfo: { name: "Cloudhal Studio" } };
      expect(auditSubject("list_pages", args, undefined).channel).toBe("mcp");
    }
    const run = { run: { id: "run_1" }, automation: { id: "auto_1" } } as unknown as RunContext;
    expect(auditSubject("list_pages", { siteId: "s", channel: "mcp" }, run).channel).toBe(
      "schedule",
    );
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

  it("places a nodeId and a menu key with the store, on the call's site only (#579)", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    const siteId = (await seedStarterSite(store, { name: "Nodes", slug: "nodes" })).id;
    const other = (await seedStarterSite(store, { name: "Other", slug: "other" })).id;
    const entry = (await store.listContentEntries(siteId))[0];
    const page = (await store.listPages(siteId))[0];
    const foreign = (await store.listContentEntries(other))[0];
    if (!entry || !page || !foreign) throw new Error("no starter content");
    const menu = await store.createMenu({ siteId, key: "audited", maxDepth: 2, items: [] });
    expect(await storedNode(store, "save_translation", { siteId, nodeId: entry.id })).toEqual({
      kind: "entry",
      id: entry.id,
    });
    expect(await storedNode(store, "set_embargo", { siteId, nodeId: page.id })).toEqual({
      kind: "page",
      id: page.id,
    });
    expect(await storedNode(store, "get_menu", { siteId, key: "audited" })).toEqual({
      kind: "menu",
      id: menu.id,
    });
    // another site's node, an unknown id, a free key, a key outside the menu tools: nothing
    expect(await storedNode(store, "list_translations", { siteId, nodeId: foreign.id })).toBe(
      undefined,
    );
    expect(await storedNode(store, "set_embargo", { siteId, nodeId: "page_nothere00001" })).toBe(
      undefined,
    );
    expect(await storedNode(store, "set_menu", { siteId, key: "free" })).toBeUndefined();
    expect(await storedNode(store, "get_site", { siteId, key: "audited" })).toBeUndefined();
    expect(await storedNode(store, "save_translation", { nodeId: entry.id })).toBeUndefined();
    // a failing read never fails the call
    const broken = {
      getContentEntry: () => Promise.reject(new Error("down")),
      getPage: () => Promise.reject(new Error("down")),
      getMenuByKey: () => Promise.reject(new Error("down")),
    };
    expect(await storedNode(broken, "save_translation", { siteId, nodeId: entry.id })).toBe(
      undefined,
    );
    expect(resultNode("set_menu", { menu: { id: "menu_9" } })).toEqual({
      node: { kind: "menu", id: "menu_9" },
    });
    expect(resultNode("delete_menu", { menu: { id: "menu_9" } })).toBeUndefined();
    await sql.close();
  });

  it("runTool records the node of nodeId and menu tools, allowed or refused (#579)", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    const siteId = (await seedStarterSite(store, { name: "Nodes", slug: "nodes" })).id;
    const entry = (await store.listContentEntries(siteId))[0];
    if (!entry) throw new Error("no starter entry");
    const audit = new AuditLog(sql);
    const ctx: ToolContext = {
      store,
      principal: { actor: { kind: "agent", id: "agent_writer001" }, scopes: ["*"], mode: "edits" },
    };
    const deps = { policy: new PolicyEngine(toolPolicies(tools)), audit, confirmed: true };
    const run = (name: string, args: Record<string, unknown>) =>
      runTool(byName[name] as (typeof tools)[number], args, ctx, deps).catch(() => undefined);
    await run("list_translations", { siteId, nodeId: entry.id });
    // no comments on this server: the call fails, its row still names the article
    await run("get_comment_thread", { siteId, nodeId: entry.id });
    const made = await run("set_menu", { siteId, key: "audited", items: [] });
    const menuId = (made?.result as { menu: { id: string } } | undefined)?.menu.id;
    if (!menuId) throw new Error(`set_menu: ${JSON.stringify(made)}`);
    await run("get_menu", { siteId, key: "audited" });
    const rows = await audit.list({ siteId, node: { kind: "entry", id: entry.id } });
    expect(rows.map((r) => [r.tool, r.outcome, r.channel])).toEqual([
      ["get_comment_thread", "error", "mcp"],
      ["list_translations", "ok", "mcp"],
    ]);
    const menuRows = await audit.list({ siteId, node: { kind: "menu", id: menuId } });
    expect(menuRows.map((r) => r.tool)).toEqual(["get_menu", "set_menu"]);
    await sql.close();
  });
});
