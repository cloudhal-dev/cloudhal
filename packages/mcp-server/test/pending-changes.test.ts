/** `pending_changes` (#279): what a publish would change, and whether a person will be asked. */
import { type AgentMode, ApprovalStore, AuditLog } from "@cloudhal/agent-runtime";
import type { Site } from "@cloudhal/core-contracts";
import { GATES_ENFORCED, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { createCloudhalMcpServer } from "../src/server.ts";

interface Pending {
  live: string;
  counts: { added: number; changed: number; removed: number };
  summary: string;
  lines: string[];
  nodes: { change: string; kind: string; id: string; fields?: string[] }[];
  more?: number;
  approval: { verdict: string; reason?: string; cause?: string; autoCheck?: string };
}

const owner = { kind: "human" as const, id: "user_owner000001" };

async function setup(mode: AgentMode, scopes: string[] = ["*"]) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore(), gates: GATES_ENFORCED });
  const site = await seedStarterSite(store, { name: "Pending", slug: "pending" });
  const audit = new AuditLog(sql);
  const approvals = new ApprovalStore(sql);
  const server = createCloudhalMcpServer({
    store,
    audit,
    approvals,
    principal: { actor: { kind: "agent", id: "agent_pending0001", name: "bot" }, scopes, mode },
    stateKey: "pending-test-state-key-0123456789abcdef",
  } as Parameters<typeof createCloudhalMcpServer>[0]);
  const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { ...r, text: (r.content as { text?: string }[])[0]?.text ?? "" };
  };
  const pending = async () => {
    const r = await call("pending_changes", { siteId: site.id });
    expect(r.isError, r.text).toBeFalsy();
    return r.structuredContent as unknown as Pending;
  };
  const publishAsPerson = async () => {
    const s = await store.createSnapshot(site.id, { actor: owner, reason: "publish" });
    await store.publish((await store.getSite(site.id)) as Site, s.id);
    return s;
  };
  return { store, site, audit, approvals, call, pending, publishAsPerson };
}

describe("pending_changes", () => {
  it("shows the approval prompt's lines and says auto mode will ask for a first publish", async () => {
    const { site, approvals, call, pending, store } = await setup("auto");
    const before = await pending();
    expect(before.live).toBe("none");
    expect(before.counts.added).toBeGreaterThan(0);
    expect(before.nodes.every((n) => n.change === "added" && !n.fields)).toBe(true);
    expect(before.nodes.map((n) => n.kind)).toContain("page");
    expect(before.approval).toMatchObject({
      verdict: "asks-a-person",
      cause: "tool",
      reason: expect.stringMatching(/^auto mode waits for a person/),
    });
    // read-only: nothing snapshotted, nothing waiting
    expect(await store.listSnapshots(site.id)).toHaveLength(0);
    expect(await approvals.list({ siteId: site.id, status: "pending" })).toHaveLength(0);
    // what the person is then asked is the same
    expect((await call("publish", { siteId: site.id })).text).toMatch(/^approval pending:/);
    const [waiting] = await approvals.list({ siteId: site.id, status: "pending" });
    expect(waiting?.prompt).toContain(before.summary);
    for (const line of before.lines) expect(waiting?.prompt).toContain(line);
  });

  it("says a low-risk article publish goes live at once in auto mode, and it does", async () => {
    const { site, call, pending, publishAsPerson, store } = await setup("auto");
    const live = await publishAsPerson();
    const created = await call("create_entry", {
      siteId: site.id,
      slug: "fresh",
      title: "Fresh",
      body: "Body.",
    });
    expect(created.isError, created.text).toBeFalsy();
    const p = await pending();
    expect(p.live).toBe(live.id);
    expect(p.counts).toEqual({ added: 1, changed: 0, removed: 0 });
    expect(p.nodes).toEqual([expect.objectContaining({ change: "added", kind: "contentEntry" })]);
    expect(p.lines).toEqual([expect.stringMatching(/^\+ article "Fresh"/)]);
    expect(p.approval).toMatchObject({
      verdict: "publishes",
      reason: expect.stringMatching(/^auto mode: published without approval/),
    });
    const published = await call("publish", { siteId: site.id });
    expect(published.isError, published.text).toBeFalsy();
    expect((await store.getSite(site.id))?.publishedSnapshotId).not.toBe(live.id);
    expect((await pending()).counts).toEqual({ added: 0, changed: 0, removed: 0 });
  });

  it("names the changed fields of every kind, without the site's live pointer", async () => {
    const { site, store, pending, publishAsPerson } = await setup("manual");
    await publishAsPerson();
    const current = (await store.getSite(site.id)) as Site;
    await store.updateSite({ ...current, name: "Renamed" });
    const [entry] = await store.listContentEntries(site.id);
    if (!entry) throw new Error("the starter has entries");
    await store.updateContentEntry({ ...entry, title: "Retitled" });
    const p = await pending();
    const byId = new Map(p.nodes.map((n) => [n.id, n]));
    expect(byId.get(site.id)).toEqual({
      change: "changed",
      kind: "site",
      id: site.id,
      fields: ["name"],
    });
    expect(byId.get(entry.id)).toEqual({
      change: "changed",
      kind: "contentEntry",
      id: entry.id,
      fields: ["title"],
    });
    expect(p.lines).toContain('~ site "site settings"');
    // manual mode: every publish asks
    expect(p.approval).toMatchObject({ verdict: "asks-a-person", cause: "tool" });
    expect(p.approval.autoCheck).toBeUndefined();
  });

  it("says an own-only publisher waits for a person when the publish carries others' work (I10)", async () => {
    const author = await setup("bypass", ["site:read", "site:publish:own"]);
    // the starter's pages are structure, not the author's own work
    expect((await author.pending()).approval).toMatchObject({
      verdict: "asks-a-person",
      cause: "role",
      reason: expect.stringMatching(/^your role publishes only your own work/),
    });
  });

  it("needs site:read, and says a caller without site:publish is refused", async () => {
    const reader = await setup("auto", ["site:read"]);
    const p = await reader.pending();
    expect(p.approval).toMatchObject({
      verdict: "refused",
      reason: expect.stringMatching(/site:publish/),
    });
    const none = await setup("auto", ["content:read"]);
    const denied = await none.call("pending_changes", { siteId: none.site.id });
    expect(denied.text).toMatch(/^denied: missing scope site:read/);
  });
});
