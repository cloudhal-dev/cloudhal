/** RFC-0059 A3 over MCP (#945): `diff_snapshots` names who made each change. */
import { AuditLog, PolicyEngine } from "@cloudhal/agent-runtime";
import type { Actor, Page } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const mira: Actor = { kind: "human", id: "user_diffauthor1", name: "Mira" };
const desk: Actor = { kind: "agent", id: "agent_diffauthor1", name: "News desk" };

it("tells a person's save from the agent's in the agent's own snapshot", async () => {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const { id: siteId } = await seedStarterSite(store, { name: "Diff", slug: "diff" });
  const first = await store.createSnapshot(siteId, { actor: mira, reason: "manual" });
  const tools = defineTools();
  const deps = { policy: new PolicyEngine(toolPolicies(tools)), audit: new AuditLog(sql) };
  const ctx: ToolContext = {
    store: store.as(desk),
    principal: { actor: desk, scopes: ["*"] },
    previewBaseUrl: "http://localhost:4321",
  };
  const tool = (name: string) => tools.find((t) => t.name === name) as (typeof tools)[number];
  const call = async (name: string, args: Record<string, unknown>) =>
    (await runTool(tool(name), { siteId, ...args }, ctx, { ...deps, confirmed: true })).result;

  // A person saves the article in Studio; then the agent changes the page.
  const [entry] = await store.listContentEntries(siteId);
  if (!entry) throw new Error("the starter has an article");
  await store.as(mira).updateContentEntry({ ...entry, title: "Hers" });
  const [home] = (await store.listPages(siteId)) as [Page];
  const saved = (await call("update_page", {
    pageId: home.id,
    rev: home.rev,
    title: "Its own",
  })) as { snapshot: { id: string } };

  const diff = (await call("diff_snapshots", {
    fromSnapshotId: first.id,
    toSnapshotId: saved.snapshot.id,
  })) as { authors: { id: string }[] };
  expect(diff.authors).toHaveLength(2);
  expect(diff.authors).toEqual(
    expect.arrayContaining([
      { id: entry.id, author: mira },
      { id: home.id, author: desk },
    ]),
  );
  const schema = tool("diff_snapshots").outputSchema as JsonSchemaType;
  expect(await fromJsonSchema(schema)["~standard"].validate(diff)).not.toHaveProperty("issues");
});
