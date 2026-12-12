/** RFC-0059 §1.6: `node_history` lists one node's versions, `revert_node` restores one of them. */
import { AuditLog, defaultScopes, PolicyEngine } from "@cloudhal/agent-runtime";
import type { ContentEntry, Page, SnapshotV1 } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_history001", name: "History Agent" };
const person = { kind: "human" as const, id: "user_history0001", name: "Editor" };

interface HistoryAnswer {
  entries: { snapshotId: string; change: string; rev: number; hash: string; kind: string }[];
  cursor?: string;
}

describe("history tools (RFC-0059 §1.6)", () => {
  let ctx: ToolContext;
  let store: SiteGraphStore;
  let policy: PolicyEngine;
  let siteId: string;
  let entry: ContentEntry;
  let audit: AuditLog;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    siteId = (await seedStarterSite(store, { name: "History Site", slug: "history" })).id;
    policy = new PolicyEngine(toolPolicies(tools));
    audit = new AuditLog(sql);
    ctx = { store, principal: { actor: agent, scopes: defaultScopes(agent) } };
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "versions",
        locale: "en",
        status: "draft",
        title: "First title",
        body: { format: "markdown", value: "The first words.\n" },
        fields: {},
        tags: [],
        author: person,
      },
      { writer: { actor: person, via: "studio" } },
    );
  });

  const call = (name: string, args: Record<string, unknown>, c: ToolContext = ctx) =>
    runTool(byName[name] as (typeof tools)[number], args, c, { policy, audit });
  const snap = () =>
    store.createSnapshot(siteId, { actor: person, reason: "manual", label: "test" });
  const hashIn = (s: SnapshotV1, id: string) => s.nodes.find((n) => n.id === id)?.hash as string;

  /** The entry in two versions, each snapshotted; returns the first one's hash. */
  async function twoVersions(): Promise<{ first: string; current: ContentEntry }> {
    const one = await snap();
    const current = await store.updateContentEntry({
      ...entry,
      title: "Second title",
      body: { format: "markdown", value: "Other words.\n" },
    });
    await snap();
    return { first: hashIn(one, entry.id), current };
  }

  it("restores an article's earlier body as a new version, with a snapshot", async () => {
    const { first, current } = await twoVersions();
    const history = (await call("node_history", { siteId, nodeId: entry.id }))
      .result as HistoryAnswer;
    expect(history.entries.map((e) => e.change)).toEqual(["changed", "added"]);
    expect(history.entries[1]?.hash).toBe(first);

    const res = await call("revert_node", {
      siteId,
      nodeId: entry.id,
      hash: first,
      rev: current.rev,
    });
    const out = res.result as {
      entry: ContentEntry;
      snapshot: { reason: string; metadata?: Record<string, string> };
    };
    expect(out.entry.title).toBe("First title");
    expect(out.entry.body.value).toBe("The first words.\n");
    expect(out.entry.rev).toBeGreaterThan(current.rev);
    expect(out.snapshot.reason).toBe("agentMutation");
    expect(out.snapshot.metadata?.["cloudhal.revert"]).toBe(first);
    const stored = await store.getContentEntry(entry.id);
    expect(stored?.title).toBe("First title");
    // The revert is itself a version in the history; nothing older went away.
    const after = (await call("node_history", { siteId, nodeId: entry.id }))
      .result as HistoryAnswer;
    expect(after.entries.map((e) => e.change)).toEqual(["changed", "changed", "added"]);
  });

  it("brings back content only: status, author and the corrections stay as they are now", async () => {
    const one = await snap();
    const first = hashIn(one, entry.id);
    const now = await store.updateContentEntry({
      ...entry,
      title: "Archived",
      status: "archived",
      summary: "Now with a summary",
    });
    await snap();
    const res = await call("revert_node", { siteId, nodeId: entry.id, hash: first, rev: now.rev });
    const out = (res.result as { entry: ContentEntry }).entry;
    expect(out.title).toBe("First title");
    expect(out.summary).toBeUndefined();
    expect(out.status).toBe("archived");
    expect(out.author).toEqual(now.author);
  });

  it("restores a page", async () => {
    const page = (await store.listPages(siteId))[0] as Page;
    const one = await snap();
    const edited = await store.updatePage({ ...page, title: "Renamed page" });
    await snap();
    const res = await call("revert_node", {
      siteId,
      nodeId: page.id,
      hash: hashIn(one, page.id),
      rev: edited.rev,
    });
    const out = res.result as { page: Page; snapshot: { metadata?: Record<string, string> } };
    expect(out.page.title).toBe(page.title);
    expect(out.page.rev).toBeGreaterThan(edited.rev);
    expect(out.snapshot.metadata?.["cloudhal.revert"]).toBe(hashIn(one, page.id));
  });

  it("refuses a stale rev as a conflict", async () => {
    const { first, current } = await twoVersions();
    await expect(
      call("revert_node", { siteId, nodeId: entry.id, hash: first, rev: current.rev - 1 }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await store.getContentEntry(entry.id))?.title).toBe("Second title");
  });

  it("refuses a hash outside the node's history, or not a hash at all", async () => {
    const { current } = await twoVersions();
    const args = { siteId, nodeId: entry.id, rev: current.rev };
    await expect(call("revert_node", { ...args, hash: "a".repeat(64) })).rejects.toMatchObject({
      code: "not_found",
      message: expect.stringContaining("not in this node's history"),
    });
    for (const hash of ["abc", "A".repeat(64), `${"a".repeat(63)}g`, "a".repeat(65)])
      await expect(call("revert_node", { ...args, hash })).rejects.toMatchObject({
        code: "invalid",
      });
    // Another node's version is not this node's history.
    const page = (await store.listPages(siteId))[0] as Page;
    const s = await snap();
    await expect(call("revert_node", { ...args, hash: hashIn(s, page.id) })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("refuses kinds other than pages and articles", async () => {
    const menu = await store.createMenu({ siteId, key: "history", maxDepth: 1, items: [] });
    const s = await snap();
    await expect(
      call("revert_node", { siteId, nodeId: menu.id, hash: hashIn(s, menu.id), rev: menu.rev }),
    ).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining("only pages and articles"),
    });
  });

  it("leaves restoring HTML a person wrote to people", async () => {
    const html = await store.updateContentEntry(
      { ...entry, body: { format: "html", value: "<p>Old HTML</p>" } },
      { writer: { actor: person, via: "studio" } },
    );
    const one = await snap();
    const now = await store.updateContentEntry(
      { ...html, body: { format: "html", value: "<p>New HTML</p>" } },
      { writer: { actor: person, via: "studio" } },
    );
    await snap();
    await expect(
      call("revert_node", { siteId, nodeId: entry.id, hash: hashIn(one, entry.id), rev: now.rev }),
    ).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("HTML") });
  });

  it("does not restore a deleted node", async () => {
    const { first, current } = await twoVersions();
    await store.deleteContentEntry(current);
    await snap();
    await expect(
      call("revert_node", { siteId, nodeId: entry.id, hash: first, rev: current.rev }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: expect.stringContaining("not supported yet"),
    });
  });

  it("pages node_history with a cursor", async () => {
    await twoVersions();
    const latest = await store.getContentEntry(entry.id);
    await store.updateContentEntry({ ...(latest as ContentEntry), title: "Third title" });
    await snap();
    const one = (await call("node_history", { siteId, nodeId: entry.id, limit: 2 }))
      .result as HistoryAnswer;
    expect(one.entries).toHaveLength(2);
    expect(one.cursor).toBeTypeOf("string");
    const two = (
      await call("node_history", { siteId, nodeId: entry.id, limit: 2, cursor: one.cursor })
    ).result as HistoryAnswer;
    expect(two.entries.map((e) => e.change)).toEqual(["added"]);
    expect(two.cursor).toBeUndefined();
    await expect(
      call("node_history", { siteId, nodeId: entry.id, cursor: "nope" }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("needs the scope that editing the node needs", async () => {
    const { first, current } = await twoVersions();
    const args = { siteId, nodeId: entry.id, hash: first, rev: current.rev };
    const reader: ToolContext = {
      ...ctx,
      principal: { actor: agent, scopes: ["site:read", "content:read"] },
    };
    expect(await call("revert_node", args, reader)).toMatchObject({
      decision: { kind: "deny", code: "missing_scope" },
    });
    // …and may still read the history.
    expect((await call("node_history", { siteId, nodeId: entry.id }, reader)).result).toBeDefined();
    // An own-limited agent may not revert someone else's article, nor any page.
    const own: ToolContext = {
      ...ctx,
      principal: { actor: agent, scopes: ["site:read", "content:read", "content:write:own"] },
    };
    await expect(call("revert_node", args, own)).rejects.toMatchObject({ code: "denied" });
    const page = (await store.listPages(siteId))[0] as Page;
    const s = await snap();
    await expect(
      call(
        "revert_node",
        { siteId, nodeId: page.id, hash: hashIn(s, page.id), rev: page.rev },
        own,
      ),
    ).rejects.toMatchObject({ code: "denied" });
    expect((await store.getContentEntry(entry.id))?.title).toBe("Second title");
  });
});
