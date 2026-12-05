/**
 * RFC-0051 phase E, on every backend: `listBrokenBlocks` over pages (component sections, surfaces,
 * rich text), entries (bodies) and the footer region, paged by node, draft or published;
 * `repairBrokenBlocks` fixing what migrations and the deterministic repairs can, in the draft only,
 * with one snapshot; a site with no confirmed manifest not judged on its theme's block names; the
 * deploy audit's counts; and auto mode's entries with drops.
 *
 * The content is written by a store whose theme declares `testimonial` (with a `tone`) and `teaser`,
 * then read by one whose theme dropped `tone` and `teaser`: a theme release that broke stored data.
 */
import type { Actor, ContentEntry, Page, Section, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { dropAllTables } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type BlockType, createBlockRegistry } from "./blocks.ts";
import {
  checkPublishedBlocks,
  droppingEntries,
  listBrokenBlocks,
  REPAIR_BLOCKS_MIGRATION,
  repairBrokenBlocks,
} from "./broken-blocks/index.ts";
import { InvariantError } from "./errors.ts";
import type { SiteGraphStoreOptions } from "./store/types.ts";
import { SiteGraphStore } from "./store.ts";
import type { CatalogMigrations } from "./surfaces/catalog/removed.ts";
import { CATALOG_UNCONFIRMED } from "./surfaces/catalog/support.ts";
import { CATALOG_VERSION } from "./surfaces/catalog/version.ts";
import type { StoreFactory } from "./testing.ts";

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };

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
  example: { props: { quote: "Hello", ...(tone ? { tone: "calm" } : {}) } },
});
const teaser: BlockType = { ...testimonial(false), name: "teaser", title: { en: "Teaser" } };

/** The theme the content was written with, and the release that broke it. */
const BEFORE = createBlockRegistry([testimonial(true), teaser]);
const AFTER = createBlockRegistry([testimonial(false)]);

const component = (id: string, type: string, props: Record<string, unknown>): Section =>
  ({ id, kind: "component", type, props }) as Section;
const surface = (id: string, components: unknown[]): Section =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as Section;

/** Catalog 1.1 removes Heading for a Text that keeps a stray prop: a repair deletes it. */
/** A hypothetical next minor, always after what writes are stamped with now. */
const NEXT_MINOR = ((major, minor) => `${major}.${Number(minor) + 1}`)(
  ...(CATALOG_VERSION.split(".") as [string, string]),
);

const HEADING_TO_TEXT: CatalogMigrations = {
  removed: [
    {
      name: "Heading",
      removedIn: NEXT_MINOR,
      migrate: (p) => ({ component: "Text", props: { text: String(p.text), stray: 1 } }),
    },
  ],
  renamed: [],
};

const DIRECTIVE = '::testimonial{quote="Hi" tone="calm"}';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvariantError) return e.code;
    throw e;
  }
  return "ok";
}

export function brokenBlocksSuite(label: string, factory: StoreFactory): void {
  describe(`RFC-0051 E broken blocks: ${label}`, () => {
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

    /** A site, a page, an entry and a footer region written under `BEFORE`, published. */
    async function seed(): Promise<{ site: Site; page: Page; entry: ContentEntry }> {
      const store = open({ blocks: BEFORE });
      const project = await store.createProject({
        name: "Blog",
        slug: "blog",
        ownerId: human.id,
        siteIds: [],
      });
      const site = await store.createSite({
        projectId: project.id,
        name: "Blog",
        slug: "blog",
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
      });
      const created = await store.createPage(site, {
        siteId: site.id,
        path: "/",
        title: "Home",
        locale: "en",
        status: "draft",
        sections: [
          component("sec_01HZX8K3Q9C1", "testimonial", { quote: "Hi", tone: "calm" }),
          component("sec_01HZX8K3Q9C2", "teaser", { quote: "Bye" }),
          surface("sec_01HZX8K3Q9S1", [
            { id: "root", component: "Stack", children: ["h", "t"] },
            { id: "h", component: "Heading", props: { text: "Hello" } },
            { id: "t", component: "testimonial", props: { quote: "Q", tone: "loud" } },
          ]),
          { id: "sec_01HZX8K3Q9R1", kind: "richText", format: "markdown", body: DIRECTIVE },
        ],
      });
      const entry = await store.createContentEntry({
        siteId: site.id,
        collection: "posts",
        slug: "hello",
        locale: "en",
        status: "draft",
        title: "Hello",
        body: { format: "markdown", value: `Intro\n\n${DIRECTIVE}\n` },
        fields: {},
        tags: [],
        author: human,
      });
      const withFooter = await store.updateSite({
        ...created.site,
        chrome: {
          footer: {
            region: surface("sec_01HZX8K3Q9F1", [
              { id: "root", component: "Stack", children: ["f"] },
              { id: "f", component: "testimonial", props: { quote: "F", tone: "calm" } },
            ]) as never,
          },
        },
      });
      const snap = await store.createSnapshot(site.id, { actor: human, reason: "publish" });
      const live = await store.publish(withFooter, snap.id);
      return { site: live, page: created.page, entry };
    }

    it("lists every place a block drops, judged against the site's catalog", async () => {
      const { site, page, entry } = await seed();
      // the release the content was written for draws all of it
      expect((await listBrokenBlocks(open({ blocks: BEFORE }), site.id)).blocks).toEqual([]);
      const r = await listBrokenBlocks(open({ blocks: AFTER }), site.id);
      expect(r).toMatchObject({ state: "draft", catalogVersion: "1.0", unconfirmed: false });
      expect(r.scanned).toBe(3);
      expect(r.nodes).toBe(3);
      expect(r.nextCursor).toBeUndefined();
      expect(
        r.blocks.map((b) => [b.nodeId, b.where, b.componentId, b.reason, b.migratable]),
      ).toEqual([
        [site.id, "footer", "sec_01HZX8K3Q9F1/f", "props", true],
        [page.id, "sections/sec_01HZX8K3Q9C1", "sec_01HZX8K3Q9C1", "props", true],
        [page.id, "sections/sec_01HZX8K3Q9C2", "sec_01HZX8K3Q9C2", "unknown", false],
        [page.id, "sections/sec_01HZX8K3Q9S1", "sec_01HZX8K3Q9S1/t", "props", true],
        [page.id, "sections/sec_01HZX8K3Q9R1", "::testimonial#1", "props", false],
        [entry.id, "body", "::testimonial#1", "props", false],
      ]);
      expect(r.blocks[1]).toEqual({
        nodeId: page.id,
        nodeKind: "page",
        title: "Home",
        where: "sections/sec_01HZX8K3Q9C1",
        componentId: "sec_01HZX8K3Q9C1",
        component: "testimonial",
        reason: "props",
        issues: [expect.stringContaining("tone")],
        migratable: true,
      });
    });

    it("pages by node with an opaque cursor, and reads chosen nodes", async () => {
      const { site, page } = await seed();
      const store = open({ blocks: AFTER });
      const seen: string[] = [];
      let cursor: string | undefined;
      let calls = 0;
      do {
        const r = await listBrokenBlocks(store, site.id, { limit: 1, cursor });
        expect(r.scanned).toBe(1);
        seen.push(...r.blocks.map((b) => b.componentId));
        cursor = r.nextCursor;
        calls++;
      } while (cursor && calls < 5);
      expect(calls).toBe(3);
      expect(seen).toHaveLength(6);
      const one = await listBrokenBlocks(store, site.id, { nodeIds: [page.id] });
      expect(one.blocks.map((b) => b.nodeId)).toEqual(Array(4).fill(page.id));
      expect(one.nextCursor).toBeUndefined();
      expect(await code(listBrokenBlocks(store, site.id, { cursor: "nope" }))).toBe(
        "invalid_query",
      );
    });

    it("repairs the draft only, with one snapshot, and reports what it left", async () => {
      const { site, page } = await seed();
      const store = open({ blocks: AFTER });
      const dry = await repairBrokenBlocks(store, site.id, { actor: human, dryRun: true });
      expect(dry.written).toBe(0);
      expect(dry.repaired.map((n) => [n.nodeId, n.fixed])).toEqual([
        [site.id, ["sec_01HZX8K3Q9F1/f"]],
        [page.id, ["sec_01HZX8K3Q9C1", "sec_01HZX8K3Q9S1/t"]],
      ]);
      expect((await store.getPage(page.id))?.rev).toBe(page.rev);

      const done = await repairBrokenBlocks(store, site.id, {
        actor: human,
        snapshot: { reason: "agentMutation", label: "repair_blocks by test" },
      });
      expect(done.written).toBe(2);
      expect(done.skipped).toEqual([]);
      expect(done.repaired.flatMap((n) => n.notes)).toEqual(
        expect.arrayContaining([expect.stringContaining('dropped unknown prop "tone"')]),
      );
      expect(done.left.map((b) => [b.componentId, b.reason])).toEqual([
        ["sec_01HZX8K3Q9C2", "unknown"],
        ["::testimonial#1", "props"],
        ["::testimonial#1", "props"],
      ]);
      const snap = await store.getSnapshot(done.snapshotId as string);
      expect(snap).toMatchObject({
        reason: "agentMutation",
        label: "repair_blocks by test",
        metadata: { "cloudhal.migration": REPAIR_BLOCKS_MIGRATION },
      });
      const saved = (await store.getPage(page.id)) as Page;
      expect(saved.sections[0]).toEqual(
        component("sec_01HZX8K3Q9C1", "testimonial", { quote: "Hi" }),
      );
      // a changed surface is stamped; the rich text is never rewritten
      expect(saved.sections[2]).toMatchObject({ catalogVersion: CATALOG_VERSION });
      expect(saved.sections[3]).toMatchObject({ body: DIRECTIVE });
      expect((await listBrokenBlocks(store, site.id)).blocks).toHaveLength(3);
      // nothing is published: the live site still drops all six
      const live = await listBrokenBlocks(store, site.id, { state: "published" });
      expect(live.blocks).toHaveLength(6);
      expect((await store.getSite(site.id))?.publishedSnapshotId).toBe(site.publishedSnapshotId);
      // nothing left to repair: no write, no snapshot
      const again = await repairBrokenBlocks(store, site.id, { actor: human });
      expect(again.written).toBe(0);
      expect(again.snapshotId).toBeUndefined();
    });

    it("applies migrations before the repairs, and stamps what it writes", async () => {
      const { site, page } = await seed();
      const tables = HEADING_TO_TEXT;
      const store = open({ blocks: BEFORE });
      const r = await listBrokenBlocks(store, site.id, { nodeIds: [page.id], tables });
      expect(r.blocks.map((b) => [b.componentId, b.component, b.migratable])).toEqual([
        ["sec_01HZX8K3Q9S1/h", "Text", true],
      ]);
      const done = await repairBrokenBlocks(store, site.id, { actor: human, tables });
      expect(done.written).toBe(1);
      const s = (await store.getPage(page.id))?.sections[2] as Extract<
        Section,
        { kind: "surface" }
      >;
      expect(s.catalogVersion).toBe(CATALOG_VERSION);
      expect(s.components[1]).toEqual({ id: "h", component: "Text", props: { text: "Hello" } });
    });

    it("does not judge theme blocks when the site's manifest is unconfirmed", async () => {
      const { site } = await seed();
      const store = open({ blocks: AFTER, catalog: { catalog: async () => CATALOG_UNCONFIRMED } });
      const r = await listBrokenBlocks(store, site.id);
      expect(r.unconfirmed).toBe(true);
      expect(r.blocks).toEqual([]);
      // primitives still are: the next minor turns Heading into a Text with a stray prop
      const removed = await listBrokenBlocks(store, site.id, { tables: HEADING_TO_TEXT });
      expect(removed.blocks.map((b) => [b.componentId, b.component, b.reason])).toEqual([
        ["sec_01HZX8K3Q9S1/h", "Text", "props"],
      ]);
    });

    it("counts published drops for the deploy audit, and finds auto mode's entries", async () => {
      const { site, page, entry } = await seed();
      const store = open({ blocks: AFTER });
      expect(await checkPublishedBlocks(store, site.id)).toEqual({
        nodes: 3,
        checked: 3,
        complete: true,
        broken: 6,
        nodesWithDrops: 3,
        byReason: { unknown: 1, props: 5, structure: 0, removed: 0 },
        migratable: 3,
        unconfirmed: false,
      });
      const ref = (n: { id: string }, kind: string) => ({ id: n.id, kind });
      const both = { added: [ref(entry, "contentEntry")], changed: [{ after: ref(page, "page") }] };
      expect([...(await droppingEntries(store, site.id, both))]).toEqual([entry.id]);
      expect([...(await droppingEntries(open({ blocks: BEFORE }), site.id, both))]).toEqual([]);
      const pagesOnly = { added: [], changed: [{ after: ref(page, "page") }] };
      expect((await droppingEntries(store, site.id, pagesOnly)).size).toBe(0);
    });
  });
}
