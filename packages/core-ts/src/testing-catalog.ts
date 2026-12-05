/**
 * RFC-0051 phase D2, the writers' catalog rules (`checkCatalog`) and the bundle asserts, on every
 * backend: a site's own blocks are checked against its renderer's manifest, a fresh unknown name is
 * refused 422 with alternatives, a fresh entry the renderer does not draw 409, an unrelated edit of
 * a page with a stale component goes through, carry-over writers and the rollback flag keep and
 * report, experimental and deprecated entries are saved with warnings, a site with no confirmed
 * manifest keeps its theme block names (primitives stay strict, Node still refuses), and a bundle
 * is refused for a missing built-in while another theme's names are kept and reported.
 */
import type { Actor, Page, Section, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { dropAllTables } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type BlockType, createBlockRegistry } from "./blocks.ts";
import { InvariantError } from "./errors.ts";
import type { CatalogReport, SiteGraphStoreOptions } from "./store/types.ts";
import { SiteGraphStore } from "./store.ts";
import { PRIMITIVES } from "./surfaces/catalog/index.ts";
import {
  CATALOG_SUPPORTED,
  CATALOG_UNCONFIRMED,
  type CatalogSupport,
  type SiteCatalogAnswer,
} from "./surfaces/catalog/support.ts";
import { exportSite, importSite } from "./sync.ts";
import type { StoreFactory } from "./testing.ts";

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };

const themeBlock = (name: string, extra: Partial<BlockType> = {}): BlockType => ({
  name,
  title: { en: name },
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    required: ["quote"],
    properties: {
      quote: { type: "string", maxLength: 200 },
      tone: { type: "string", enum: ["calm", "loud"] },
    },
  },
  example: { props: { quote: "Hello", tone: "calm" } },
  ...extra,
});

/** The attached site's renderer: its own theme blocks, which the admin's bundle lacks. */
const SITE_BLOCKS = createBlockRegistry([
  themeBlock("testimonial"),
  themeBlock("teaser", { stability: "experimental" }),
  themeBlock("old-quote", { stability: "deprecated" }),
]);

/** A site Worker double: answers `answer`, records the names each call asked about. */
function siteWorker(answer: SiteCatalogAnswer) {
  const asked: (readonly string[] | undefined)[] = [];
  let current = answer;
  const support: CatalogSupport = {
    catalog: async (_siteId, options) => {
      asked.push(options?.names);
      return current;
    },
  };
  return {
    support,
    asked,
    set: (a: SiteCatalogAnswer) => {
      current = a;
    },
  };
}

const component = (id: string, type: string, props: Record<string, unknown>): Section =>
  ({ id, kind: "component", type, props }) as Section;
const surface = (id: string, components: unknown[]): Section =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as Section;

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvariantError) return e.code;
    throw e;
  }
  return "ok";
}

export function catalogSuite(label: string, factory: StoreFactory): void {
  describe(`RFC-0051 D2 catalog rules: ${label}`, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    const open = (extra: Partial<SiteGraphStoreOptions> = {}) =>
      new SiteGraphStore({ sql, blobs, ...extra });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      await dropAllTables(sql);
      await open().init();
    });

    afterAll(async () => {
      await sql?.close();
      await factory.dispose?.();
    });

    async function bootstrap(store: SiteGraphStore): Promise<{ site: Site; page: Page }> {
      const project = await store.createProject({
        name: "Attached",
        slug: "attached",
        ownerId: human.id,
        siteIds: [],
      });
      const site = await store.createSite({
        projectId: project.id,
        name: "Attached",
        slug: "attached",
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "docs" },
      });
      const { page, site: s } = await store.createPage(site, {
        siteId: site.id,
        path: "/",
        title: "Home",
        locale: "en",
        status: "draft",
        sections: [{ id: "sec_01HZX8K3Q9OP", kind: "hero", heading: "Hello" }],
      });
      return { site: s, page };
    }

    it("checks an attached site's block against its manifest, which the admin's bundle lacks", async () => {
      const w = siteWorker({ version: "1.0", hash: "a".repeat(64), blocks: SITE_BLOCKS });
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      expect(store.blocks.get("testimonial")).toBeUndefined();
      const bad = store.updatePage({
        ...page,
        sections: [...page.sections, component("sec_t0000001", "testimonial", { tone: "x" })],
      });
      await expect(bad).rejects.toMatchObject({
        code: "invalid_props",
        details: {
          type: "testimonial",
          issues: expect.arrayContaining([
            { path: "quote", message: "required" },
            expect.objectContaining({ path: "tone", allowedValues: ["calm", "loud"] }),
          ]),
        },
      });
      const saved = await store.updatePage({
        ...page,
        sections: [...page.sections, component("sec_t0000001", "testimonial", { quote: "Yes" })],
      });
      expect(saved.sections.at(-1)).toMatchObject({ type: "testimonial" });
      // The write asked the site about the name it wrote fresh (the re-ask on a missing name).
      expect(w.asked.some((names) => names?.includes("testimonial"))).toBe(true);
    });

    it("refuses a fresh unknown name with 422 and the nearest names the site knows", async () => {
      const w = siteWorker({ version: "1.0", hash: "a".repeat(64), blocks: SITE_BLOCKS });
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      const p = store.updatePage({
        ...page,
        sections: [
          ...page.sections,
          component("sec_t0000001", "testimonal", { quote: "Yes" }),
          surface("sec_s0000001", [{ id: "root", component: "Hologram" }]),
        ],
      });
      await expect(p).rejects.toBeInstanceOf(InvariantError);
      const e = (await p.catch((x: unknown) => x)) as InvariantError;
      expect(e.code).toBe("unknown_component");
      const issues = e.details.issues as { path: string; name: string; alternatives: string[] }[];
      expect(issues.map((i) => [i.path, i.name])).toEqual([
        ["/sections/1/type", "testimonal"],
        ["/sections/2/components/0/component", "Hologram"],
      ]);
      expect(issues[0]?.alternatives[0]).toBe("testimonial");
      expect(issues[1]?.alternatives.length).toBeGreaterThan(0);
      expect(await store.getPage(page.id)).toEqual(page);
    });

    it("gives 409 for a fresh entry the site's renderer does not draw", async () => {
      // The site Worker's manifest lists every primitive but Divider (an older renderer).
      const primitives = PRIMITIVES.map((p) => p.name).filter((n) => n !== "Divider");
      const w = siteWorker({ version: "1.0", hash: "b".repeat(64), primitives });
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      const divided = surface("sec_s0000001", [
        { id: "root", component: "Stack", children: ["d"] },
        { id: "d", component: "Divider" },
      ]);
      const p = store.updatePage({ ...page, sections: [...page.sections, divided] });
      await expect(p).rejects.toMatchObject({
        code: "catalog_unsupported",
        details: {
          catalogVersion: "1.0",
          issues: [{ path: "/sections/1/components/1/component", name: "Divider" }],
        },
      });
      // Carried over from another node, it is kept.
      const kept = await store.updatePage(
        { ...page, sections: [...page.sections, divided] },
        { carryOver: true },
      );
      expect(kept.sections).toHaveLength(2);
    });

    it("lets an unrelated edit through on a page with stale components", async () => {
      const w = siteWorker({ version: "1.0", hash: "a".repeat(64), blocks: SITE_BLOCKS });
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      // Stored before: a block the site no longer knows, and one whose props no longer fit.
      const stale = await store.updatePage(
        {
          ...page,
          sections: [
            ...page.sections,
            component("sec_gone000001", "pricing-table", { plans: [] }),
            component("sec_t0000001", "testimonial", { quote: "Yes" }),
            surface("sec_s0000001", [{ id: "root", component: "Hologram" }]),
          ],
        },
        { carryOver: true },
      );
      const stricter = createBlockRegistry([
        themeBlock("testimonial", {
          props: {
            type: "object",
            additionalProperties: false,
            required: ["quote", "author"],
            properties: {
              quote: { type: "string", maxLength: 200 },
              author: { type: "string", maxLength: 80 },
            },
          },
          example: { props: { quote: "Hello", author: "Ada" } },
        }),
      ]);
      w.set({ version: "1.0", hash: "c".repeat(64), blocks: stricter });
      let report: CatalogReport | undefined;
      const edited = await store.updatePage(
        { ...stale, title: "Home, renamed" },
        { onCatalog: (r) => (report = r) },
      );
      expect(edited.title).toBe("Home, renamed");
      expect(report?.unknownBlocks).toEqual(["Hologram", "pricing-table"]);
      // Editing the stale block under its stored name is checked against today's schema.
      const retold = edited.sections.map((s) =>
        s.id === "sec_t0000001" ? component(s.id, "testimonial", { quote: "No" }) : s,
      );
      expect(await code(store.updatePage({ ...edited, sections: retold }))).toBe("invalid_props");
      // An unknown block edited under its stored name is kept (a person can still change it).
      const relabelled = edited.sections.map((s) =>
        s.id === "sec_gone000001" ? component(s.id, "pricing-table", { plans: ["pro"] }) : s,
      );
      const kept = await store.updatePage({ ...edited, sections: relabelled });
      expect(kept.sections.find((s) => s.id === "sec_gone000001")).toMatchObject({
        props: { plans: ["pro"] },
      });
    });

    it("saves experimental and deprecated entries with warnings", async () => {
      const w = siteWorker({ version: "1.0", hash: "a".repeat(64), blocks: SITE_BLOCKS });
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      let report: CatalogReport | undefined;
      await store.updatePage(
        {
          ...page,
          sections: [
            ...page.sections,
            component("sec_x0000001", "teaser", { quote: "Soon" }),
            component("sec_x0000002", "old-quote", { quote: "Once" }),
          ],
        },
        { onCatalog: (r) => (report = r) },
      );
      expect(report?.warnings.map((x) => [x.path, x.name, x.stability])).toEqual([
        ["/sections/1/type", "teaser", "experimental"],
        ["/sections/2/type", "old-quote", "deprecated"],
      ]);
    });

    it("a site with no confirmed manifest keeps its theme's block names; primitives and Node refuse", async () => {
      const w = siteWorker(CATALOG_UNCONFIRMED);
      const store = open({ catalog: w.support });
      const { page } = await bootstrap(store);
      const body = 'Hi.\n\n::pricing-table{plan="pro"}\n\n:::aside\nNote\n:::\n';
      const written: Section[] = [
        ...page.sections,
        component("sec_p0000001", "pricing-table", { plans: [] }),
        { id: "sec_m0000001", kind: "richText", format: "markdown", body } as Section,
        surface("sec_s0000001", [
          { id: "root", component: "Stack", children: ["m"] },
          { id: "m", component: "menu-card" },
        ]),
      ];
      let report: CatalogReport | undefined;
      const saved = await store.updatePage(
        { ...page, sections: written },
        { onCatalog: (r) => (report = r) },
      );
      expect(saved.sections).toHaveLength(4);
      expect(report?.unknownBlocks).toEqual(["aside", "menu-card", "pricing-table"]);
      // A fresh unknown primitive is still 422; built-ins are still checked.
      const holo = surface("sec_s0000002", [{ id: "root", component: "Hologram" }]);
      const e = (await store
        .updatePage({ ...saved, sections: [...saved.sections, holo] })
        .catch((x: unknown) => x)) as InvariantError;
      expect(e.code).toBe("unknown_component");
      expect(e.details.issues).toEqual([expect.objectContaining({ name: "Hologram" })]);
      const callout = component("sec_c0000001", "callout", { tone: "loud" });
      expect(
        await code(store.updatePage({ ...saved, sections: [...saved.sections, callout] })),
      ).toBe("invalid_props");
      // Node (this release's catalog with the store's registry) and no `catalog` option refuse.
      for (const strict of [open({ catalog: CATALOG_SUPPORTED }), open()]) {
        const fresh = component("sec_p0000002", "pricing-grid", {});
        expect(
          await code(strict.updatePage({ ...saved, sections: [...saved.sections, fresh] })),
        ).toBe("unknown_component");
      }
    });

    it("the rollback flag turns the 422 back into keep-and-report", async () => {
      const store = open({ unknownComponents: "keep" });
      const { page } = await bootstrap(store);
      let report: CatalogReport | undefined;
      const saved = await store.updatePage(
        { ...page, sections: [...page.sections, component("sec_p0000001", "pricing-table", {})] },
        { onCatalog: (r) => (report = r) },
      );
      expect(saved.sections.at(-1)).toMatchObject({ type: "pricing-table" });
      expect(report?.unknownBlocks).toEqual(["pricing-table"]);
      expect(
        await code(
          open().updatePage({
            ...saved,
            sections: [...saved.sections, component("sec_p0000002", "pricing-grid", {})],
          }),
        ),
      ).toBe("unknown_component");
    });

    it("carry-over writers keep and report; entries and the footer region follow the rules", async () => {
      const store = open();
      const { site, page } = await bootstrap(store);
      let report: CatalogReport | undefined;
      const copy = await store.createPage(
        site,
        {
          siteId: site.id,
          path: "/copy",
          title: "Copy",
          locale: "en",
          status: "draft",
          sections: [component("sec_c0000001", "pricing-table", {})],
        },
        { carryOver: true, onCatalog: (r) => (report = r) },
      );
      expect(copy.page.sections[0]).toMatchObject({ type: "pricing-table" });
      expect(report?.unknownBlocks).toEqual(["pricing-table"]);
      const entry = await store.createContentEntry({
        siteId: site.id,
        collection: "posts",
        locale: "en",
        slug: "hello",
        title: "Hello",
        status: "draft",
        author: human,
        body: { format: "markdown", value: "Hello." },
        fields: {},
        tags: [],
      } as never);
      expect(
        await code(
          store.updateContentEntry({
            ...entry,
            body: { format: "markdown", value: 'Hello.\n\n::pricing-table{plan="pro"}\n' },
          }),
        ),
      ).toBe("unknown_component");
      const fresh = await store.getSite(site.id);
      if (!fresh) throw new Error("no site");
      const region = surface("sec_footreg001", [{ id: "root", component: "Hologram" }]);
      expect(
        await code(store.updateSite({ ...fresh, chrome: { footer: { region: region as never } } })),
      ).toBe("unknown_component");
      expect(page.sections).toHaveLength(1);
    });

    it("a bundle is refused for a missing built-in; another theme's names are kept and reported", async () => {
      const store = open({ unknownComponents: "keep" });
      const { page } = await bootstrap(store);
      await store.updatePage({
        ...page,
        sections: [
          ...page.sections,
          component("sec_p0000001", "pricing-table", {}),
          surface("sec_s0000001", [
            { id: "root", component: "Stack", children: ["d"] },
            { id: "d", component: "Divider" },
          ]),
        ],
      });
      const bundle = await exportSite({ sql, blobs }, page.siteId);
      const all = siteWorker({ version: "1.0", hash: "a".repeat(64) });
      const result = await importSite({ sql, blobs }, bundle, {
        mode: "replace",
        catalog: { blocks: store.blocks, catalog: all.support },
      });
      expect(result.unknownBlocks).toEqual(["pricing-table"]);
      const primitives = PRIMITIVES.map((p) => p.name).filter((n) => n !== "Divider");
      const older = siteWorker({ version: "1.0", hash: "b".repeat(64), primitives });
      await expect(
        importSite({ sql, blobs }, bundle, {
          mode: "replace",
          catalog: { blocks: store.blocks, catalog: older.support },
        }),
      ).rejects.toMatchObject({
        code: "catalog_unsupported",
        details: { issues: [expect.objectContaining({ name: "Divider" })] },
      });
    });
  });
}
