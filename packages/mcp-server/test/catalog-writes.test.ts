/**
 * RFC-0051 phase D2 over MCP: fresh unknown names are refused with the nearest names the site
 * knows (`patch_draft`, `update_page`), stored ones and carry-over writers' are kept and reported
 * (`unknownBlocks`): `import_surface` with another A2UI catalog and `save_translation`.
 */
import { AuditLog, defaultScopes, PolicyEngine } from "@cloudhal/agent-runtime";
import type { Page, Section, Site } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { foreignA2uiCatalog, namesIn } from "../src/surface-catalog.ts";
import { defineTools, runTool, type ToolContext, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_builder01", name: "Builder" };
const pricing = { id: "sec_pricing0001", kind: "component", type: "pricing-table", props: {} };

describe("catalog rules over MCP (RFC-0051 D2)", () => {
  let ctx: ToolContext;
  let policy: PolicyEngine;
  let audit: AuditLog;
  let store: SiteGraphStore;
  let site: Site;
  let home: Page;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    site = await seedStarterSite(store, { name: "Build Site", slug: "build" });
    site = await store.updateSite({ ...site, locales: ["en", "es"] });
    home = (await store.listPages(site.id)).find((p) => p.path === "/") as Page;
    policy = new PolicyEngine(toolPolicies(tools));
    audit = new AuditLog(sql);
    ctx = { store, principal: { actor: agent, scopes: defaultScopes(agent) } };
  });

  const call = async (name: string, args: Record<string, unknown>) =>
    (await runTool(byName[name] as (typeof tools)[number], args, ctx, { policy, audit }))
      .result as Record<string, unknown>;

  it("patch_draft refuses a fresh unknown component with the nearest names", async () => {
    const surface = {
      id: "sec_surface0001",
      kind: "surface",
      catalog: "blog@1",
      components: [{ id: "root", component: "Hologram" }],
    };
    const p = call("patch_draft", {
      siteId: site.id,
      pageId: home.id,
      rev: home.rev,
      ops: [{ op: "add", path: "/sections/-", value: surface }],
    });
    await expect(p).rejects.toMatchObject({ code: "invalid_surface" });
    const issues = (
      (await p.catch((e: { details: unknown }) => e.details)) as {
        issues: { alternatives?: string[] }[];
      }
    ).issues;
    expect(issues.some((i) => (i.alternatives?.length ?? 0) > 0)).toBe(true);
  });

  it("update_page refuses a fresh unknown block type (422) and keeps a stored one", async () => {
    await expect(
      call("update_page", {
        siteId: site.id,
        pageId: home.id,
        rev: home.rev,
        sections: [...home.sections, pricing],
      }),
    ).rejects.toMatchObject({
      code: "unknown_component",
      details: { issues: [expect.objectContaining({ name: "pricing-table" })] },
    });
    // Carried over by an earlier writer, an unrelated edit keeps it and says so.
    const kept = await store.updatePage(
      { ...home, sections: [...home.sections, pricing as Section] },
      { carryOver: true },
    );
    const r = await call("update_page", {
      siteId: site.id,
      pageId: home.id,
      rev: kept.rev,
      title: "Home, again",
    });
    expect(r.unknownBlocks).toEqual(["pricing-table"]);
  });

  it("import_surface keeps another A2UI catalog's components and reports them", async () => {
    const messages = [
      {
        version: "v0.9",
        createSurface: { surfaceId: "s", catalogId: "https://example.com/catalog.json" },
      },
      {
        version: "v0.9",
        updateComponents: {
          surfaceId: "s",
          components: [
            { id: "root", component: "Column", children: ["c"] },
            { id: "c", component: "FancyCard" },
          ],
        },
      },
    ];
    expect(foreignA2uiCatalog(messages)).toBe(true);
    const r = await call("import_surface", {
      siteId: site.id,
      pageId: home.id,
      rev: home.rev,
      format: "a2ui",
      document: messages,
    });
    expect(r.unknownBlocks).toEqual(expect.arrayContaining(["FancyCard"]));
  });

  it("save_translation keeps the source's unknown blocks and reports them", async () => {
    const source = await store.updatePage(
      { ...home, sections: [...home.sections, pricing as Section] },
      { carryOver: true },
    );
    const r = await call("save_translation", {
      siteId: site.id,
      nodeId: source.id,
      locale: "es",
      title: "Inicio",
      path: "/es",
      sections: source.sections,
      engine: "test",
    });
    expect((r.node as Page).sections.at(-1)).toMatchObject({ type: "pricing-table" });
    expect(r.unknownBlocks).toEqual(["pricing-table"]);
  });

  it("collects the names operations write, for the re-ask", () => {
    expect(
      namesIn([
        { id: "s", kind: "surface", components: [{ id: "r", component: "Stack" }] },
        { id: "t", kind: "component", type: "testimonial", props: { type: "x" } },
        "plain",
      ]).sort(),
    ).toEqual(["Stack", "testimonial"]);
  });
});
