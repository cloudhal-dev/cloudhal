/** RFC-0020 §6: an agent builds a page surface op by op over MCP. */
import { AuditLog, defaultScopes, PolicyEngine } from "@cloudhal/agent-runtime";
import type { Page, SurfaceSection } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { CATALOG_VERSION } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { defineTools, runTool, type ToolContext, ToolError, toolPolicies } from "../src/tools.ts";

const tools = defineTools();
const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
const agent = { kind: "agent" as const, id: "agent_builder01", name: "Builder" };

describe("surface tools", () => {
  let ctx: ToolContext;
  let policy: PolicyEngine;
  let audit: AuditLog;
  let siteId: string;
  let home: Page;

  beforeEach(async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    siteId = (await seedStarterSite(store, { name: "Build Site", slug: "build" })).id;
    home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    policy = new PolicyEngine(toolPolicies(tools));
    audit = new AuditLog(sql);
    ctx = {
      store,
      principal: { actor: agent, scopes: defaultScopes(agent) },
      previewBaseUrl: "http://localhost:4321",
    };
  });

  const call = async (name: string, args: Record<string, unknown>) =>
    (await runTool(byName[name] as (typeof tools)[number], args, ctx, { policy, audit })).result;

  it("get_catalog returns the theme's catalog as instructions", async () => {
    const r = (await call("get_catalog", { siteId })) as {
      catalog: string;
      catalogVersion: string;
      components: string[];
      tiers: Record<"stable" | "experimental" | "deprecated", string[]>;
      instructions: string;
    };
    expect(r.catalog).toBe("blog@1");
    expect(r.components).toEqual(
      expect.arrayContaining(["Stack", "Heading", "Tabs", "callout", "faq"]),
    );
    expect(r.instructions).toContain("## Components");
    // RFC-0051 §1: the site's version (1.0 without a site Worker's answer), this release's core
    // version, and every component under exactly one tier.
    expect(r.catalogVersion).toBe("1.0");
    expect(r.instructions.split("\n")[0]).toBe(
      `# Cloudhal surfaces — catalog blog@1 · core ${CATALOG_VERSION}`,
    );
    expect([...r.tiers.stable, ...r.tiers.experimental, ...r.tiers.deprecated].sort()).toEqual(
      [...r.components].sort(),
    );
    expect(r.tiers.stable).toEqual(expect.arrayContaining(["Stack", "callout"]));
  });

  it("get_catalog gives a tier and the chunks and topics asked for (RFC-0054 §3)", async () => {
    type Answer = {
      instructions: string;
      detail: string;
      topics: string[];
      included: { components: string[]; topics: string[] };
      unknown: string[];
      tokens: number;
    };
    const full = (await call("get_catalog", { siteId })) as Answer;
    expect(full.detail).toBe("full");
    const core = (await call("get_catalog", {
      siteId,
      detail: "core",
      components: ["Carousel", "callout", "Slideshow"],
      topics: ["motion"],
    })) as Answer;
    expect(core.tokens).toBeLessThan(full.tokens);
    expect(core.instructions).toContain("### Carousel (");
    expect(core.instructions).toContain("### callout (");
    expect(core.instructions).toContain("## Topic: motion");
    expect(core.instructions).not.toContain("## Topic: icons");
    expect(core.included.topics).toEqual(["motion"]);
    expect(core.unknown).toEqual(["Slideshow"]);
    expect(core.topics).toContain("calculators");
    // The index names the theme's blocks too, by their description.
    const index = (await call("get_catalog", { siteId, detail: "index" })) as Answer;
    expect(index.instructions).toContain("- callout");
    expect(index.instructions).not.toContain("## Rules");
  });

  it("patch_draft builds a surface over calls, repairs and reports, and snapshots", async () => {
    const first = (await call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [
        {
          op: "add",
          path: "/sections/-",
          value: {
            id: "sec_pricing0001",
            kind: "surface",
            catalog: "blog@1",
            components: [{ id: "root", component: "stack", children: [] }],
            data: { headline: "Pricing" },
          },
        },
      ],
    })) as { page: Page; repairs: string[]; snapshot: { id: string } };
    expect(first.repairs).toEqual(['root: component "stack" → "Stack"']);
    expect(first.snapshot.id).toMatch(/^snap_/);
    const at = first.page.sections.length - 1;
    const second = (await call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: first.page.rev,
      ops: [
        {
          op: "add",
          path: `/sections/${at}/components/-`,
          value: {
            id: "title",
            component: "Heading",
            props: { text: { path: "/headline" }, level: 2 },
          },
        },
        { op: "add", path: `/sections/${at}/components/0/children/-`, value: "title" },
      ],
    })) as { page: Page; repairs: string[] };
    const s = second.page.sections[at] as SurfaceSection;
    expect(s.components.map((c) => c.id)).toEqual(["root", "title"]);
    expect(s.components[0]?.children).toEqual(["title"]);
    expect(second.page.status).toBe(home.status);
  });

  it("answers invalid_surface with JSON Pointers, and conflicts on a stale rev", async () => {
    const bad = call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [
        {
          op: "add",
          path: "/sections/-",
          value: {
            id: "sec_broken00001",
            kind: "surface",
            catalog: "blog@1",
            components: [{ id: "root", component: "Heading", props: { level: 7 } }],
          },
        },
      ],
    });
    await expect(bad).rejects.toBeInstanceOf(ToolError);
    await expect(bad).rejects.toMatchObject({
      code: "invalid_surface",
      details: {
        // Neither the text (repair never writes an example's words, #413) nor the level is guessed.
        issues: [
          {
            code: "VALIDATION_FAILED",
            path: `/sections/${home.sections.length}/components/0/props/text`,
            message: "required",
          },
          {
            code: "VALIDATION_FAILED",
            path: `/sections/${home.sections.length}/components/0/props/level`,
            message: "at most 4",
          },
        ],
      },
    });
    await expect(
      call("patch_draft", {
        siteId,
        pageId: home.id,
        rev: home.rev + 5,
        ops: [{ op: "replace", path: "/title", value: "x" }],
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      call("patch_draft", {
        siteId,
        pageId: home.id,
        rev: home.rev,
        ops: [{ op: "replace", path: "/status", value: "published" }],
      }),
    ).rejects.toMatchObject({ code: "invalid_surface" });
  });

  it("import_surface brings A2UI messages and json-render specs in; export_surface takes them out", async () => {
    const v = "v0.9";
    const catalogId = "https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json";
    const a2ui = [
      { version: v, createSurface: { surfaceId: "promo", catalogId } },
      {
        version: v,
        updateComponents: {
          surfaceId: "promo",
          components: [
            { id: "root", component: "Column", children: ["title", "email", "cta"] },
            { id: "title", component: "Text", text: { path: "/title" }, variant: "h2" },
            { id: "email", component: "TextField", label: "Email", value: { path: "/email" } },
            {
              id: "cta",
              component: "Button",
              child: "cta-label",
              variant: "primary",
              action: { functionCall: { call: "openUrl", args: { url: "/start" } } },
            },
            { id: "cta-label", component: "Text", text: "Start" },
          ],
        },
      },
      { version: v, updateDataModel: { surfaceId: "promo", value: { title: "Try it free" } } },
    ];
    const imported = (await call("import_surface", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      format: "a2ui",
      // JSON Lines, as A2UI streams them
      document: a2ui.map((m) => JSON.stringify(m)).join("\n"),
    })) as { page: Page; sectionId: string; notes: string[]; repairs: string[] };
    expect(imported.sectionId).toMatch(/^sec_/);
    const section = imported.page.sections.at(-1) as SurfaceSection;
    expect(section).toMatchObject({
      id: imported.sectionId,
      kind: "surface",
      catalog: "blog@1",
      data: { title: "Try it free" },
    });
    // RFC-0022 §2: the text field arrives as a local input bound to the same data
    expect(section.components.map((c) => c.component)).toEqual([
      "Stack",
      "Heading",
      "TextField",
      "Button",
    ]);

    const exported = (await call("export_surface", {
      siteId,
      pageId: home.id,
      sectionId: imported.sectionId,
      format: "a2ui",
    })) as { document: Record<string, unknown>[]; notes: string[] };
    expect(exported.document[0]).toEqual({
      version: v,
      createSurface: { surfaceId: imported.sectionId, catalogId },
    });
    const spec = (await call("export_surface", {
      siteId,
      pageId: home.id,
      sectionId: imported.sectionId,
      format: "json-render",
    })) as { document: { root: string; elements: Record<string, { type: string }> } };
    expect(spec.document.elements.root?.type).toBe("Stack");

    // the spec comes back in, replacing the section; a broken document is refused, not stored
    const replaced = (await call("import_surface", {
      siteId,
      pageId: home.id,
      rev: imported.page.rev,
      format: "json-render",
      document: {
        ...spec.document,
        elements: {
          ...spec.document.elements,
          root: { type: "Stack", props: { gap: "xl" }, children: ["title"] },
        },
      },
      replaceSectionId: imported.sectionId,
    })) as { page: Page; sectionId: string };
    expect(replaced.sectionId).toBe(imported.sectionId);
    expect((replaced.page.sections.at(-1) as SurfaceSection).components.map((c) => c.id)).toEqual([
      "root",
      "title",
    ]);
    await expect(
      call("import_surface", {
        siteId,
        pageId: home.id,
        rev: replaced.page.rev,
        format: "json-render",
        document: "{nope",
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      call("import_surface", {
        siteId,
        pageId: home.id,
        rev: replaced.page.rev,
        format: "json-render",
        document: {
          root: "x",
          elements: {
            x: { type: "Tabs", children: ["h"] },
            h: { type: "Heading", props: { text: "Not a tab" } },
          },
        },
      }),
    ).rejects.toMatchObject({ code: "invalid_surface" });
  });
});

describe("build observer (RFC-0020 §6)", () => {
  it("patch_draft reports applied changes and refused builds", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    const siteId = (await seedStarterSite(store, { name: "Watched", slug: "watched" })).id;
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const seen: string[] = [];
    const ctx: ToolContext = {
      store,
      principal: { actor: agent, scopes: defaultScopes(agent) },
      build: {
        pageChanged: (c) => {
          seen.push(`changed ${c.tool} rev ${c.page.rev} repairs ${c.repairs?.length}`);
        },
        // An observer may be async (a Durable Object round trip): the tool waits for it.
        patchRejected: async (r) => {
          await Promise.resolve();
          seen.push(`rejected ${r.tool} ${r.issues.length}`);
        },
      },
    };
    const policy = new PolicyEngine(toolPolicies(tools));
    const audit = new AuditLog(sql);
    const run = (args: Record<string, unknown>) =>
      runTool(byName.patch_draft as (typeof tools)[number], args, ctx, { policy, audit });
    await run({
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [{ op: "replace", path: "/title", value: "Live" }],
    });
    await expect(
      run({
        siteId,
        pageId: home.id,
        rev: home.rev + 1,
        ops: [
          {
            op: "add",
            path: "/sections/-",
            value: {
              id: "sec_x00000001",
              kind: "surface",
              catalog: "blog@1",
              components: [{ id: "root", component: "Hologram" }],
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "invalid_surface" });
    expect(seen).toEqual([
      `changed patch_draft rev ${home.rev + 1} repairs 0`,
      "rejected patch_draft 1",
    ]);
  });
});
