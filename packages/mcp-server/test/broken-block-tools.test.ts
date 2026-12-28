/**
 * RFC-0051 §4 over a real MCP client: list_broken_blocks and repair_blocks through the policy
 * engine (scopes, plan and manual modes, the audit), and auto mode's `drops` rule. The content is
 * written under a theme that declares `testimonial` with a `tone`, then served by one that
 * dropped `tone`: a theme release that broke stored data.
 */
import { type AgentMode, ApprovalStore, AuditLog, type Scope } from "@cloudhal/agent-runtime";
import type { Page, Section } from "@cloudhal/core-contracts";
import { nodeHash, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { createCloudhalMcpServer } from "../src/server.ts";

const testimonial = (tone: boolean): BlockType => ({
  name: "testimonial",
  title: { en: "Testimonial" },
  where: ["section", "body"],
  props: {
    type: "object",
    additionalProperties: false,
    required: ["quote"],
    properties: {
      quote: { type: "string", maxLength: 200 },
      ...(tone ? { tone: { type: "string", enum: ["calm", "loud"] } } : {}),
    },
  },
  example: { props: { quote: "Hello" } },
});

const owner = { kind: "human" as const, id: "user_owner000001", name: "Owner" };

async function setup(mode: AgentMode, scopes: Scope[] = ["*" as Scope]) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const blobs = new MemoryBlobStore();
  const before = new SiteGraphStore({
    sql,
    blobs,
    blocks: createBlockRegistry([testimonial(true)]),
  });
  const store = new SiteGraphStore({
    sql,
    blobs,
    blocks: createBlockRegistry([testimonial(false)]),
  });
  const site = await seedStarterSite(before, { name: "Broken", slug: "broken" });
  const audit = new AuditLog(sql);
  const approvals = new ApprovalStore(sql);
  const server = createCloudhalMcpServer({
    store,
    audit,
    approvals,
    principal: { actor: { kind: "agent", id: "agent_broken0001", name: "bot" }, scopes, mode },
    stateKey: "broken-test-state-key-0123456789abcdefgh",
  });
  const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { ...r, text: (r.content as { text?: string }[])[0]?.text ?? "" };
  };
  /** A page section the new theme no longer draws, written under the old one. */
  const breakPage = async (): Promise<Page> => {
    const page = (await before.listPages(site.id))[0] as Page;
    const section = {
      id: "sec_01HZX8K3Q9C1",
      kind: "component",
      type: "testimonial",
      props: { quote: "Hi", tone: "calm" },
    } as Section;
    return before.updatePage({ ...page, sections: [...page.sections, section] });
  };
  /** `n` more pages with that section, inserted as they would be stored. */
  const breakPages = async (n: number) => {
    const page = await breakPage();
    const at = new Date().toISOString();
    const copies = Array.from({ length: n - 1 }, async (_, i) => {
      const id = `page_copy${String(i).padStart(6, "0")}`;
      const copy: Page = { ...page, id, path: `/copy-${i}` };
      return {
        sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'page', ?, ?, ?, ?, ?, ?)",
        params: [
          id,
          site.id,
          `/copy-${i}`,
          page.rev,
          await nodeHash(copy),
          JSON.stringify(copy),
          at,
          at,
        ],
      };
    });
    await sql.batch(await Promise.all(copies));
  };
  const publishAsPerson = async () => {
    const s = await before.createSnapshot(site.id, { actor: owner, reason: "publish" });
    await before.publish((await before.getSite(site.id)) as NonNullable<typeof site>, s.id);
  };
  return { store, before, site, audit, approvals, call, breakPage, breakPages, publishAsPerson };
}

describe("broken block tools over MCP (RFC-0051 §4)", () => {
  it("lists, then repairs the draft with one audited snapshot", async () => {
    const { store, site, audit, call, breakPage } = await setup("edits");
    const page = await breakPage();
    const listed = await call("list_broken_blocks", { siteId: site.id });
    expect(listed.isError, listed.text).toBeFalsy();
    const out = listed.structuredContent as { blocks: Record<string, unknown>[]; state: string };
    expect(out.state).toBe("draft");
    expect(out.blocks).toEqual([
      {
        nodeId: page.id,
        nodeKind: "page",
        title: page.title,
        where: "sections/sec_01HZX8K3Q9C1",
        componentId: "sec_01HZX8K3Q9C1",
        component: "testimonial",
        reason: "props",
        issues: [expect.stringContaining("tone")],
        migratable: true,
      },
    ]);
    const repaired = await call("repair_blocks", { siteId: site.id });
    expect(repaired.isError, repaired.text).toBeFalsy();
    const r = repaired.structuredContent as {
      written: number;
      snapshot: { id: string };
      left: unknown[];
    };
    expect(r).toMatchObject({ written: 1, left: [] });
    expect((await store.getSnapshot(r.snapshot.id))?.reason).toBe("agentMutation");
    const row = (await audit.list({ siteId: site.id })).find((x) => x.tool === "repair_blocks");
    expect(row).toMatchObject({ decision: "allow", outcome: "ok", snapshotId: r.snapshot.id });
    expect(
      (
        (await call("list_broken_blocks", { siteId: site.id })).structuredContent as {
          blocks: unknown[];
        }
      ).blocks,
    ).toEqual([]);
  });

  it("asked for 200 nodes, repairs 50 and says how to go on (#924)", async () => {
    const { site, call, breakPages } = await setup("edits");
    await breakPages(60);
    type Out = { written: number; scanned: number; nodes: number; nextCursor?: string };
    const first = await call("repair_blocks", { siteId: site.id, limit: 200 });
    expect(first.isError, first.text).toBeFalsy();
    const a = first.structuredContent as Out;
    expect(a).toMatchObject({ written: 50, skipped: [], left: [] });
    expect(a.scanned).toBeLessThan(a.nodes);
    const cursor = a.nextCursor as string;
    const next = await call("repair_blocks", { siteId: site.id, limit: 200, cursor });
    const b = next.structuredContent as Out;
    expect(b).toMatchObject({ written: 10, scanned: a.nodes - a.scanned, skipped: [], left: [] });
    expect(b.nextCursor).toBeUndefined();
  });

  it("follows modes and scopes: plan refuses, manual asks a person, no content:write denies", async () => {
    const plan = await setup("plan");
    await plan.breakPage();
    expect((await plan.call("list_broken_blocks", { siteId: plan.site.id })).isError).toBeFalsy();
    const refused = await plan.call("repair_blocks", { siteId: plan.site.id });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/plan mode/);

    const manual = await setup("manual");
    await manual.breakPage();
    expect((await manual.call("repair_blocks", { siteId: manual.site.id })).text).toMatch(
      /^approval pending:/,
    );

    const reader = await setup("edits", ["site:read", "content:read"]);
    await reader.breakPage();
    const denied = await reader.call("repair_blocks", { siteId: reader.site.id });
    expect(denied.isError).toBe(true);
    expect(denied.text).toMatch(/content:write/);
  });

  it("auto: a publish that takes an entry with broken blocks live waits for a person", async () => {
    const { before, site, approvals, call, publishAsPerson } = await setup("auto");
    await publishAsPerson();
    await before.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: "broken",
      locale: "en",
      status: "draft",
      title: "Broken",
      body: { format: "markdown", value: 'Intro\n\n::testimonial{quote="Hi" tone="calm"}\n' },
      fields: {},
      tags: [],
      author: owner,
    });
    const publish = await call("publish", { siteId: site.id });
    expect(publish.text).toMatch(/^approval pending:/);
    const [waiting] = await approvals.list({ siteId: site.id, status: "pending" });
    expect(waiting?.autoCheck).toMatchObject({ lowRisk: false, code: "drops" });
  });
});
