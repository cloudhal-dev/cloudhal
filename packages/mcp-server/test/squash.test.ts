/** RFC-0059 §4.4 over MCP (#677): what an agent gets for a folded snapshot. */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it } from "vitest";
import { foldedSession } from "../../core-ts/src/testing-squash-kit.ts";
import { SegmentSnapshots } from "../src/live-room-segment.ts";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();

describe("squashed snapshots over MCP", () => {
  let ctx: ToolContext;
  let deps: { policy: PolicyEngine; audit: AuditLog };
  let s: Awaited<ReturnType<typeof foldedSession>>;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    s = await foldedSession({ sql: () => sql, blobs: () => blobs }, "mcp");
    deps = { policy: new PolicyEngine(toolPolicies(tools)), audit: new AuditLog(sql) };
    ctx = {
      store,
      principal: {
        actor: { kind: "agent", id: "agent_squash00001", name: "Squash Agent" },
        scopes: ["*"],
      },
      previewBaseUrl: "http://localhost:4321",
    };
  });

  const tool = (name: string) => tools.find((t) => t.name === name) as (typeof tools)[number];
  const call = (name: string, args: Record<string, unknown>, confirmed = false) =>
    runTool(tool(name), { siteId: s.w.siteId, ...args }, ctx, { ...deps, confirmed });
  const refusal = () => ({
    code: "snapshot_squashed",
    details: { snapshotId: s.a, squashedInto: s.c },
  });

  it("list_snapshots names the target, in the declared shape", async () => {
    const { result } = await call("list_snapshots", {});
    const { snapshots } = result as { snapshots: { id: string; squashedInto?: string }[] };
    expect(snapshots.find((x) => x.id === s.a)?.squashedInto).toBe(s.c);
    const schema = tool("list_snapshots").outputSchema as JsonSchemaType;
    expect(await fromJsonSchema(schema)["~standard"].validate(result)).not.toHaveProperty("issues");
  });

  it("diff_snapshots and diff_node refuse with the target; revert_node still works", async () => {
    const page = await s.w.page();
    await expect(
      call("diff_snapshots", { fromSnapshotId: s.a, toSnapshotId: s.live }),
    ).rejects.toMatchObject(refusal());
    await expect(call("diff_node", { nodeId: page.id, fromSnapshotId: s.a })).rejects.toMatchObject(
      refusal(),
    );
    const history = (await call("node_history", { nodeId: page.id })).result as {
      entries: { snapshotId: string; hash: string }[];
    };
    const hash = history.entries.find((e) => e.snapshotId === s.a)?.hash;
    const reverted = await call("revert_node", { nodeId: page.id, hash, rev: page.rev });
    expect(reverted.result).toMatchObject({ page: { title: "One" } });
  });

  it("rollback is refused before anyone is asked, then asks about the target", async () => {
    await expect(call("rollback", { snapshotId: s.a })).rejects.toMatchObject(refusal());
    await expect(call("rollback", { snapshotId: s.a }, true)).rejects.toMatchObject(refusal());
    await expect(
      call("rollback", { snapshotId: s.a, confirmSquashedInto: s.live }, true),
    ).rejects.toMatchObject(refusal());
    // Approvals would show that id as the target of a rollback that goes elsewhere.
    for (const confirmed of [false, true])
      await expect(
        call("rollback", { snapshotId: s.c, confirmSquashedInto: s.live }, confirmed),
      ).rejects.toThrow(/not folded into/);
    expect((await s.w.site()).publishedSnapshotId).toBe(s.live);

    const args = { siteId: s.w.siteId, snapshotId: s.a, confirmSquashedInto: s.c };
    expect((await call("rollback", args)).decision.kind).not.toBe("allow");
    const prompt = await tool("rollback").approvalPrompt?.(args, ctx);
    expect(prompt).toContain("was folded into a later one");
    expect(prompt).toContain(s.c);
    const done = await call("rollback", args, true);
    expect(done.result).toMatchObject({ site: { publishedSnapshotId: s.c } });
  });

  it("a live room whose opening snapshot was folded opens another one", async () => {
    const segment = new SegmentSnapshots(ctx.store, () => {});
    segment.restore(s.a);
    const input = { actor: ctx.principal.actor, reason: "agentMutation" as const };
    const opened = await segment.opening(s.w.siteId, input);
    expect(opened.id).not.toBe(s.a);
    expect(segment.id).toBe(opened.id);
  });
});
