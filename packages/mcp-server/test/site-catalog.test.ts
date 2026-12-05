/**
 * RFC-0051 phase D1: the catalog reads use the registry of the renderer serving the site. An
 * attached site's theme block (from its site Worker's manifest, `SiteGraphStoreOptions.catalog`)
 * shows in `list_block_types` and `get_catalog`; the installation's bundled theme block does not
 * stand for it; writes still check against the bundle (D2).
 */
import { AuditLog, defaultScopes, PolicyEngine } from "@cloudhal/agent-runtime";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { type CatalogSupport, PRIMITIVES } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_builder01", name: "Builder" };

const block = (name: string): BlockType => ({
  name,
  title: { en: name },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", maxLength: 200 } },
  },
  example: { props: { text: "Hello" } },
});

async function world(catalog?: CatalogSupport) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const store = new SiteGraphStore({
    sql,
    blobs: new MemoryBlobStore(),
    // the installation's own theme: bundled into the admin
    blocks: createBlockRegistry([block("testimonial")]),
    ...(catalog ? { catalog } : {}),
  });
  const siteId = (await seedStarterSite(store, { name: "Bistro", slug: "bistro" })).id;
  const policy = new PolicyEngine(toolPolicies(tools));
  const audit = new AuditLog(sql);
  const ctx: ToolContext = {
    store,
    principal: { actor: agent, scopes: defaultScopes(agent) },
    previewBaseUrl: "http://localhost:4321",
  };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await runTool(byName[name] as (typeof tools)[number], args, ctx, { policy, audit })).result;
  return { siteId, call };
}

type CatalogResult = { catalog: string; catalogVersion: string; components: string[] };
type TypesResult = { types: { name: string }[] };

describe("catalog reads use the site's registry", () => {
  it("an attached site's theme block shows in list_block_types and get_catalog", async () => {
    // what the attached site Worker's manifest gave: its own theme, without Chart
    const attached: CatalogSupport = {
      catalog: async () => ({
        version: "1.0",
        hash: "a".repeat(64),
        blocks: createBlockRegistry([block("menu-card")]),
        primitives: PRIMITIVES.map((p) => p.name).filter((n) => n !== "Chart"),
        omit: [],
      }),
    };
    const { siteId, call } = await world(attached);
    const types = ((await call("list_block_types", { siteId })) as TypesResult).types.map(
      (t) => t.name,
    );
    expect(types).toEqual(expect.arrayContaining(["callout", "faq", "menu-card"]));
    expect(types).not.toContain("testimonial");
    const c = (await call("get_catalog", { siteId })) as CatalogResult;
    expect(c.catalogVersion).toBe("1.0");
    expect(c.components).toEqual(expect.arrayContaining(["Stack", "callout", "menu-card"]));
    expect(c.components).not.toContain("testimonial");
    expect(c.components).not.toContain("Chart");
  });

  it("without an answer (old site Worker, restarted isolate): the bundle at 1.0", async () => {
    const { siteId, call } = await world();
    const types = ((await call("list_block_types", { siteId })) as TypesResult).types.map(
      (t) => t.name,
    );
    expect(types).toContain("testimonial");
    const c = (await call("get_catalog", { siteId })) as CatalogResult;
    expect(c.catalogVersion).toBe("1.0");
    expect(c.components).toContain("testimonial");
    expect(c.components).toContain("Chart");
  });
});
