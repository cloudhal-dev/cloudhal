/**
 * RFC-0051 §4–§5: read-time migrations (`migrateSurface` with a synthetic `REMOVED` table),
 * repairs after migration, drops, the fence info string's `catalogVersion`, and stamps.
 */
import type {
  ComponentSection,
  Page,
  Section,
  Site,
  SurfaceSection,
} from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createBlockRegistry } from "../src/blocks.ts";
import type { Directive } from "../src/directives.ts";
import { nodeHash } from "../src/hash.ts";
import { seedStarterSite } from "../src/seed.ts";
import { stampSections } from "../src/store/stamps.ts";
import { SiteGraphStore } from "../src/store.ts";
import {
  CATALOG_VERSION,
  type CatalogMigrations,
  catalogVersionOf,
  componentSectionDrop,
  createCatalog,
  directiveDrop,
  markdownDrops,
  migrateDirective,
  migrateSurface,
  nearestComponent,
  parseSurfaceFence,
  patchPage,
  repairComponent,
  surfaceDrops,
} from "../src/surfaces.ts";
import { copySite } from "../src/sync.ts";

/** Catalog 1.2 removed `Hero` (migrated into a Band with a Heading), 1.3 renamed Text's `body`. */
const TABLES: CatalogMigrations = {
  removed: [
    {
      name: "Hero",
      removedIn: "1.2",
      replacement: "Band",
      migrate: (props) => ({ component: "Heading", props: { text: String(props.title ?? "") } }),
    },
    { name: "Ticker", removedIn: "1.2" },
  ],
  renamed: [
    { component: "Text", from: "body", to: "text", renamedIn: "1.3" },
    { component: "callout", from: "message", to: "content", renamedIn: "1.10" },
  ],
};

const surface = (components: unknown[], extra: Record<string, unknown> = {}): SurfaceSection =>
  ({
    id: "sec_surface0001",
    kind: "surface",
    catalog: "blog@1",
    components,
    ...extra,
  }) as SurfaceSection;

const catalog = createCatalog();

describe("migrateSurface (RFC-0051 §5)", () => {
  const old = surface([
    { id: "root", component: "Stack", children: ["h", "t"] },
    { id: "h", component: "Hero", props: { title: "Hello" } },
    { id: "t", component: "Text", props: { body: "Words" } },
  ]);

  it("applies removals and renamed props after the section's own version, purely", () => {
    const frozen = JSON.stringify(old);
    const m = migrateSurface(old, "1.0", TABLES);
    expect(m.section.components[1]).toEqual({
      id: "h",
      component: "Heading",
      props: { text: "Hello" },
    });
    expect(m.section.components[2]).toEqual({
      id: "t",
      component: "Text",
      props: { text: "Words" },
    });
    expect(m.notes).toEqual([
      'h: component "Hero" → "Heading" (removed in 1.2)',
      't: prop "body" → "text" (renamed in 1.3)',
    ]);
    expect(JSON.stringify(old)).toBe(frozen);
    expect(surfaceDrops(m.section, catalog, "body")).toEqual([]);
  });

  it("skips steps the stamp already has, compares versions numerically, keeps unchanged objects", () => {
    expect(migrateSurface(old, "1.2", TABLES).notes).toEqual([
      't: prop "body" → "text" (renamed in 1.3)',
    ]);
    expect(migrateSurface(old, "1.3", TABLES).section).toBe(old);
    expect(
      migrateSurface({ ...old, catalogVersion: "1.3" } as SurfaceSection, undefined, TABLES).notes,
    ).toEqual([]);
    expect(migrateSurface(old).section).toBe(old);
    const callout = {
      id: "sec_callout0001",
      kind: "component",
      type: "callout",
      props: { message: "Hi" },
      catalogVersion: "1.9",
    } as ComponentSection;
    expect(migrateSurface(callout, undefined, TABLES).section.props).toEqual({ content: "Hi" });
    expect(migrateSurface({ ...callout, catalogVersion: "1.10" }, undefined, TABLES).notes).toEqual(
      [],
    );
    expect(catalogVersionOf({ catalogVersion: "01.0" })).toBe("1.0");
  });

  it("drops a removed component without a migration with reason removed", () => {
    const s = surface([
      { id: "root", component: "Stack", children: ["x"] },
      { id: "x", component: "Ticker", props: {} },
    ]);
    expect(surfaceDrops(s, catalog, "sections/sec_surface0001", TABLES)).toEqual([
      {
        where: "sections/sec_surface0001",
        id: "sec_surface0001/x",
        reason: "removed",
        component: "Ticker",
        issues: ['/components/1/component "Ticker" is not in the catalog'],
      },
    ]);
  });
});

describe("repairs after migration (RFC-0051 §5)", () => {
  it("moves a renamed prop instead of deleting it, and reports every deletion", () => {
    const r = repairComponent(
      { id: "t", component: "Text", props: { body: "Kept", junk: 1 } },
      catalog,
      TABLES,
    );
    expect(r.component.props).toEqual({ text: "Kept" });
    expect(r.notes).toEqual([
      't: prop "body" → "text" (renamed in 1.3)',
      't (Text): dropped unknown prop "junk"',
    ]);
    // Without the table the old name is an unknown prop, deleted and reported.
    expect(
      repairComponent({ id: "t", component: "Text", props: { text: "x", body: "Lost" } }, catalog)
        .notes,
    ).toEqual(['t (Text): dropped unknown prop "body"']);
  });

  it("never snaps a removed name onto another component", () => {
    const tables: CatalogMigrations = {
      removed: [{ name: "Cards", removedIn: "1.1", replacement: "Grid" }],
      renamed: [],
    };
    expect(nearestComponent("Cards", catalog)).toBe("Card");
    expect(nearestComponent("Cards", catalog, tables)).toBeUndefined();
    const r = repairComponent({ id: "c", component: "Cards" }, catalog, tables);
    expect(r.component.component).toBe("Cards");
  });

  it("patchPage migrates stored sections before it repairs and applies operations", () => {
    const page = {
      title: "P",
      sections: [
        surface([
          { id: "root", component: "Stack", children: ["t"] },
          { id: "t", component: "Text", props: { body: "Old words" } },
        ]),
      ],
    } as unknown as Page;
    const r = patchPage(
      page,
      // `text` exists only once the stored `body` has moved to it.
      [{ op: "replace", path: "/sections/0/components/1/props/text", value: "New words" }],
      catalog,
      { tables: TABLES },
    );
    const t = (r.value.sections[0] as SurfaceSection).components[1];
    expect(t?.props).toEqual({ text: "New words" });
    expect(r.notes).toContain('t: prop "body" → "text" (renamed in 1.3)');
  });
});

describe("drops (RFC-0051 §4)", () => {
  const registry = createBlockRegistry();

  it("lists unknown and misfitting components in reading order, and a structural surface whole", () => {
    const s = surface([
      { id: "root", component: "Stack", children: ["a", "b", "c"] },
      { id: "a", component: "Nope" },
      { id: "b", component: "Heading", props: { text: 42 } },
      { id: "c", component: "Text", props: { text: "fine" } },
    ]);
    const drops = surfaceDrops(s, catalog, "footer");
    expect(drops.map((d) => [d.id, d.reason, d.component])).toEqual([
      ["sec_surface0001/a", "unknown", "Nope"],
      ["sec_surface0001/b", "props", "Heading"],
    ]);
    const broken = surface([{ id: "root", component: "Stack", children: ["missing"] }]);
    expect(surfaceDrops(broken, catalog, "footer")).toMatchObject([
      { id: "sec_surface0001", reason: "structure" },
    ]);
  });

  it("covers component sections, directives and fences of a markdown value", () => {
    expect(
      componentSectionDrop(
        { id: "sec_x00000001", kind: "component", type: "callout", props: { tone: "loud" } },
        registry,
        "sections/sec_x00000001",
      ),
    ).toMatchObject({ id: "sec_x00000001", reason: "props", component: "callout" });
    expect(
      componentSectionDrop(
        { id: "sec_x00000002", kind: "component", type: "pricing-table", props: {} },
        registry,
        "sections/sec_x00000002",
      ),
    ).toMatchObject({ reason: "unknown" });
    const md = [
      '::button{label="Go" href="https://example.com"}',
      "",
      '::button{label="No link"}',
      "",
      "::mystery{}",
      "",
      '```surface {"id":"calc","catalog":"blog@1","catalogVersion":"1.0"}',
      '{"id":"root","component":"Stack","children":["x"]}',
      '{"id":"x","component":"Heading","props":{"text":1}}',
      "```",
      "",
      '```surface {"id":"bad","catalog":"blog@1","catalogVersion":"01.0"}',
      '{"id":"root","component":"Stack"}',
      "```",
    ].join("\n");
    expect(markdownDrops(md, registry, "fields/summary").map((d) => [d.id, d.reason])).toEqual([
      ["calc/x", "props"],
      ["bad", "structure"],
      ["::button#2", "props"],
      ["::mystery#1", "unknown"],
    ]);
  });

  it("migrates a directive as unstamped before checking it", () => {
    const d: Directive = { name: "callout", attrs: { message: "Hi" }, fence: 2 };
    expect(migrateDirective(d, undefined, TABLES)).toMatchObject({
      name: "callout",
      attrs: { content: "Hi" },
    });
    expect(migrateDirective(d)).toBe(d);
    const hero: Directive = { name: "Ticker", attrs: {}, fence: 2 };
    expect(directiveDrop(hero, registry, { where: "body", n: 1, tables: TABLES })).toMatchObject({
      id: "::Ticker#1",
      reason: "removed",
    });
  });
});

describe("the fence info string's catalogVersion (RFC-0051 §5)", () => {
  it("reads a valid one onto the surface and flags a bad one", () => {
    const ok = parseSurfaceFence('{"id":"a","catalog":"blog@1","catalogVersion":"1.10"}', []);
    expect(ok.catalogVersion).toBe("1.10");
    expect(ok.section.catalogVersion).toBe("1.10");
    expect(ok.issues).toEqual([]);
    for (const bad of ["01.0", "1", "1.0.0", 1, "1.00000"]) {
      const f = parseSurfaceFence(
        JSON.stringify({ id: "a", catalog: "blog@1", catalogVersion: bad }),
        [],
      );
      expect(f.catalogVersion).toBeUndefined();
      expect(f.issues.map((i) => i.path)).toEqual(["/info/catalogVersion"]);
    }
    expect(parseSurfaceFence('{"id":"a","catalog":"blog@1"}', []).section).not.toHaveProperty(
      "catalogVersion",
    );
  });

  it("stays linear on a 100k-character adversarial version", () => {
    for (const version of [
      "1".repeat(100_000),
      `1.${"0".repeat(100_000)}`,
      `${"9.".repeat(50_000)}x`,
    ]) {
      const started = performance.now();
      const f = parseSurfaceFence(
        JSON.stringify({ id: "a", catalog: "blog@1", catalogVersion: version }),
        [],
      );
      expect(f.catalogVersion).toBeUndefined();
      expect(performance.now() - started).toBeLessThan(200);
    }
  });
});

describe("stamps (RFC-0051 §5)", () => {
  const callout = (content: string, extra: Record<string, unknown> = {}): Section =>
    ({
      id: "sec_callout0001",
      kind: "component",
      type: "callout",
      props: { content },
      ...extra,
    }) as Section;
  const theme = {
    id: "sec_theme000001",
    kind: "component",
    type: "testimonial",
    props: { q: 1 },
  } as Section;

  it("stamps changed built-in sections, keeps unchanged ones and ignores writers' values", () => {
    const stored = [callout("Old", { catalogVersion: "0.9" }), theme];
    const same = stampSections([callout("Old", { catalogVersion: "5.0" }), theme], stored);
    expect(same.sections[0]).toBe(stored[0]);
    expect(same.sections[1]).toBe(theme);
    const changed = stampSections(
      [callout("New", { catalogVersion: "5.0" }), { ...theme, props: { q: 2 } } as Section],
      stored,
    );
    expect(changed.sections[0]).toMatchObject({ catalogVersion: CATALOG_VERSION });
    expect(changed.sections[1]).not.toHaveProperty("catalogVersion");
    expect(stampSections([callout("Fresh")], undefined).sections[0]).toMatchObject({
      catalogVersion: CATALOG_VERSION,
    });
  });

  it("compares after migration and stores a changed section migrated", () => {
    const stored = [callout("", { props: { message: "Hi" }, catalogVersion: "1.9" })];
    // The writer sent the stored section back as it read it: unchanged, kept with its stamp.
    expect(stampSections(stored, stored, TABLES).sections[0]).toBe(stored[0]);
    // The writer sent the migrated form: the same content, still unchanged.
    const migrated = stampSections([callout("Hi")], stored, TABLES);
    expect(migrated.sections[0]).toBe(stored[0]);
    expect(migrated.migrated[0]).toMatchObject({ props: { content: "Hi" } });
    const edited = stampSections([callout("", { props: { message: "Hello" } })], stored, TABLES);
    expect(edited.sections[0]).toMatchObject({
      props: { content: "Hello" },
      catalogVersion: CATALOG_VERSION,
    });
  });
});

describe("stamps in the store (RFC-0051 §5)", () => {
  async function open() {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    return { sql, blobs, store };
  }

  it("stamps what a write changes, keeps the rest, and push keeps stamps as they are", async () => {
    const src = await open();
    const site = (await seedStarterSite(src.store, { name: "Stamps", slug: "stamps" })) as Site;
    const s1 = surface([
      { id: "root", component: "Stack", children: ["t"] },
      { id: "t", component: "Text", props: { text: "One" } },
    ]);
    const { page } = await src.store.createPage(site, {
      siteId: site.id,
      path: "/stamped",
      title: "Stamped",
      locale: site.defaultLocale,
      status: "draft",
      sections: [
        { ...s1, catalogVersion: "9.9" } as Section,
        { id: "sec_callout0001", kind: "component", type: "callout", props: { content: "A" } },
      ],
    } as never);
    expect(page.sections.map((s) => (s as { catalogVersion?: string }).catalogVersion)).toEqual([
      CATALOG_VERSION,
      CATALOG_VERSION,
    ]);
    // An old stamp written below the writers (as push would) survives an unrelated edit.
    const old = {
      ...page,
      sections: [{ ...page.sections[0], catalogVersion: "0.9" }, page.sections[1]],
    };
    await src.sql.run("UPDATE nodes SET body = ?, hash = ? WHERE id = ?", [
      JSON.stringify(old),
      await nodeHash(old),
      page.id,
    ]);
    const edited = await src.store.updatePage({
      ...(old as Page),
      title: "Edited",
      sections: [
        { ...(old.sections[0] as Section), catalogVersion: undefined } as unknown as Section,
        {
          ...(old.sections[1] as ComponentSection),
          props: { content: "B" },
          catalogVersion: "0.1",
        },
      ],
    });
    expect((edited.sections[0] as SurfaceSection).catalogVersion).toBe("0.9");
    expect(edited.sections[1]).toMatchObject({
      props: { content: "B" },
      catalogVersion: CATALOG_VERSION,
    });
    // Push and import write rows as they come: the old stamp crosses unchanged.
    const dst = await open();
    await copySite(src, dst, site.id);
    const copied = await dst.store.getPage(page.id);
    expect((copied?.sections ?? [])[0]).toMatchObject({ catalogVersion: "0.9" });
  });
});
