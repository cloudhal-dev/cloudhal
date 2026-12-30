/**
 * #645: write tools and `list_snapshots` answer with snapshot summaries (the Snapshot contract
 * without `nodes`), so a result no longer grows with the site, and they declare that shape. Since
 * RFC-0059 1c-2 (#689) a summary names its tree in `refs` once the snapshot has one.
 */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { JsonSchema } from "../src/common.ts";
import { SNAPSHOT_SUMMARY } from "../src/content-shared.ts";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_summaries01", name: "Summary Agent" };

/** The issues `schema` finds in `value` (none when it validates). */
async function issues(schema: JsonSchema, value: unknown): Promise<readonly unknown[]> {
  const result = await fromJsonSchema(schema as JsonSchemaType)["~standard"].validate(value);
  return "issues" in result && result.issues ? result.issues : [];
}

describe("snapshot summaries in tool results (#645)", () => {
  let ctx: ToolContext;
  let policy: PolicyEngine;
  let audit: AuditLog;
  let siteId: string;
  let sql: BetterSqlite3Driver;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    siteId = (await seedStarterSite(store, { name: "Summary Site", slug: "summary" })).id;
    policy = new PolicyEngine(toolPolicies(tools));
    audit = new AuditLog(sql);
    ctx = {
      store,
      principal: { actor: agent, scopes: ["*"] },
      previewBaseUrl: "http://localhost:4321",
    };
  });

  /** Calls `name` (approved) and checks its result against its declared output schema. */
  async function call(name: string, args: Record<string, unknown>) {
    const def = byName[name] as (typeof tools)[number];
    const out = await runTool(def, args, ctx, { policy, audit, confirmed: true });
    expect(out.decision.kind, name).toBe("allow");
    expect(await issues(def.outputSchema, out.result), name).toEqual([]);
    return out.result as Record<string, unknown>;
  }

  it("a write tool's snapshot has no nodes and validates against its outputSchema", async () => {
    const out = await call("create_entry", {
      siteId,
      slug: "summarized",
      title: "Summarized",
      body: "# Hi\n\nThere.",
    });
    const snapshot = out.snapshot as Record<string, unknown>;
    expect(snapshot).not.toHaveProperty("nodes");
    expect(snapshot).toMatchObject({ siteId, reason: "agentMutation", summary: { removed: 0 } });
    expect(snapshot.id).toMatch(/^snap_/);
    // The full snapshot is still in the store, refs and all.
    const stored = await ctx.store.getSnapshot(snapshot.id as string);
    expect(stored?.nodes.length).toBeGreaterThan(1);
    // The declared shape refuses the refs: a result carrying them would fail the server's check.
    expect(await issues(SNAPSHOT_SUMMARY, stored)).not.toEqual([]);
  });

  it("create_snapshot, list_snapshots and publish answer with summaries", async () => {
    const made = await call("create_snapshot", { siteId, label: "Before" });
    expect(made.snapshot).not.toHaveProperty("nodes");
    const published = await call("publish", { siteId, label: "Live" });
    expect(published.snapshot).not.toHaveProperty("nodes");
    expect(published.snapshot).toMatchObject({ reason: "publish", label: "Live" });
    const { snapshots, publishedSnapshotId } = await call("list_snapshots", { siteId });
    const list = snapshots as Record<string, unknown>[];
    expect(list.map((s) => s.reason)).toEqual(["publish", "manual"]);
    expect(list.every((s) => !("nodes" in s))).toBe(true);
    expect(publishedSnapshotId).toBe(list[0]?.id);
    // RFC-0059 §5.2: each names its tree, as the row stores it.
    for (const s of [made.snapshot, published.snapshot, ...list] as Record<string, unknown>[]) {
      const row = await ctx.store.snapshotRefs.summary(s.id as string);
      expect(row?.refs).toBeDefined();
      expect(s.refs).toEqual(row?.refs);
    }
    expect(list[0]).toEqual(published.snapshot);
  });

  it("leaves refs out for a snapshot the backfill has not reached", async () => {
    const made = await call("create_snapshot", { siteId });
    const id = (made.snapshot as { id: string }).id;
    expect(made.snapshot).toMatchObject({ refs: { format: "tree/1" } });
    // As if written before trees: the v1 body back (rows with a tree store the header, #685).
    const v1 = JSON.stringify(await ctx.store.getSnapshot(id));
    await sql.run(
      "UPDATE snapshots SET body = ?, root = NULL, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
      [v1, id],
    );
    const { snapshots } = await call("list_snapshots", { siteId, limit: 1 });
    const [first] = snapshots as Record<string, unknown>[];
    expect(first?.id).toBe(id);
    expect(first).not.toHaveProperty("refs");
  });

  it("no tool declares a snapshot with node refs", () => {
    const full: string[] = [];
    for (const tool of tools) {
      const props = (tool.outputSchema.properties ?? {}) as Record<string, JsonSchema>;
      const items = (props.snapshots?.items ?? undefined) as JsonSchema | undefined;
      // A write's snapshot is its summary or a pending one (#984).
      const either = (props.snapshot?.anyOf ?? [props.snapshot]) as (JsonSchema | undefined)[];
      for (const snap of [...either, items])
        if (snap && "nodes" in ((snap.properties ?? {}) as object)) full.push(tool.name);
    }
    expect(full).toEqual([]);
  });
});
