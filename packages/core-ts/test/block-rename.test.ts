/**
 * RFC-0051 §2: `renameBlockType` on the store. A theme renamed its `ch-quote` block (refused at
 * deploy since phase B) to `quote-card`; stored content moves with it — component sections, page
 * surfaces, richText sections, entry bodies, field values, props markdown and the footer region —
 * as drafts only, with one snapshot afterwards.
 */
import type { ContentEntry, Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type BlockType, createBlockRegistry } from "../src/blocks.ts";
import {
  BLOCK_RENAME_MIGRATION,
  renameBlockType,
  SiteGraphStore,
  seedStarterSite,
} from "../src/index.ts";

const actor = { kind: "human" as const, id: "user_renamer001", name: "Owner" };

const quote = (name: string): BlockType => ({
  name,
  title: "Quote",
  where: ["section", "body"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { author: { type: "string", maxLength: 80 } },
  },
  example: { props: { author: "Ada" } },
});

const surface = (id: string): SurfaceSection => ({
  id,
  kind: "surface" as const,
  catalog: "blog@1",
  components: [
    { id: "root", component: "Stack", children: ["q", "t"] },
    { id: "q", component: "ch-quote", props: { author: "Lin" } },
    { id: "t", component: "Text", props: { text: "ch-quote is a name" } },
  ],
});

const BODY = [
  "Intro.",
  "",
  '::ch-quote{author="Ada"}',
  "",
  '> ::ch-quote{author="Quoted"}',
  "",
  '```surface {"id":"more","catalog":"blog@1"}',
  '{"id":"root","component":"Stack","children":["q"]}',
  '{"id":"q","component":"ch-quote","props":{"author":"Bo"}}',
  "```",
].join("\n");

describe("blocks rename on the store (RFC-0051 §2)", () => {
  let sql: BetterSqlite3Driver;
  let blobs: MemoryBlobStore;
  let store: SiteGraphStore;
  let site: Site;
  let page: Page;
  let entry: ContentEntry;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    blobs = new MemoryBlobStore();
    // The old theme declared both names, as it could before phase B.
    const old = new SiteGraphStore({
      sql,
      blobs,
      blocks: createBlockRegistry([quote("ch-quote"), quote("quote-card")]),
    });
    site = (await old.getSite((await seedStarterSite(old, { name: "Q", slug: "q" })).id)) as Site;
    await old.createSnapshot(site.id, { actor, reason: "publish", label: "live" });
    const created = await old.createPage(site, {
      siteId: site.id,
      path: "/quotes",
      title: "Quotes",
      locale: "en",
      status: "draft",
      sections: [
        { id: "sec_quote00001", kind: "component", type: "ch-quote", props: { author: "Ada" } },
        {
          id: "sec_callout0001",
          kind: "component",
          type: "callout",
          props: { content: 'Read this:\n\n::ch-quote{author="Nested"}' },
        },
        surface("sec_surface0001"),
        { id: "sec_text000001", kind: "richText", format: "markdown", body: BODY },
      ],
    });
    site = created.site;
    page = created.page;
    entry = await old.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: "quoted",
      locale: "en",
      status: "draft",
      title: "Quoted",
      body: { format: "markdown", value: BODY },
      fields: { aside: '::ch-quote{author="Field"}', count: 3 },
      tags: [],
      author: actor,
    });
    site = await old.updateSite({
      ...((await old.getSite(site.id)) as Site),
      chrome: { footer: { region: surface("sec_footreg001") as never } },
    });
    // The new theme declares only quote-card.
    store = new SiteGraphStore({ sql, blobs, blocks: createBlockRegistry([quote("quote-card")]) });
  });

  it("dry run counts every place and writes nothing", async () => {
    const before = await store.listSnapshots(site.id);
    const r = await renameBlockType(store, site.id, {
      from: "ch-quote",
      to: "quote-card",
      actor,
      dryRun: true,
    });
    expect(r).toMatchObject({
      dryRun: true,
      done: true,
      written: 0,
      nodes: { pages: 1, entries: 1, site: 1 },
      counts: { sections: 1, surfaceComponents: 2, directives: 4, fenceComponents: 2 },
    });
    expect(r.leftovers.map((l) => l.count)).toEqual([1, 1]);
    expect((await store.getPage(page.id))?.rev).toBe(page.rev);
    expect(await store.listSnapshots(site.id)).toHaveLength(before.length);
  });

  it("renames drafts only and takes one snapshot", async () => {
    const before = await store.listSnapshots(site.id);
    const published = (await store.getSite(site.id))?.publishedSnapshotId;
    const r = await renameBlockType(store, site.id, { from: "ch-quote", to: "quote-card", actor });
    expect(r).toMatchObject({ done: true, written: 3, skipped: [] });
    expect(r.counts).toEqual({
      sections: 1,
      surfaceComponents: 2,
      directives: 4,
      fenceComponents: 2,
    });

    const p = (await store.getPage(page.id)) as Page;
    expect(p.sections[0]).toMatchObject({ type: "quote-card", props: { author: "Ada" } });
    expect(JSON.stringify(p.sections[1])).toContain('::quote-card{author=\\"Nested\\"}');
    expect(JSON.stringify(p.sections[2])).toContain('"component":"quote-card"');
    expect(JSON.stringify(p.sections[2])).toContain('"text":"ch-quote is a name"');
    const text = p.sections[3] as { body: string };
    expect(text.body).toContain('::quote-card{author="Ada"}');
    expect(text.body).toContain('> ::ch-quote{author="Quoted"}'); // a leftover, as written
    expect(text.body).toContain('{"id":"q","component":"quote-card","props":{"author":"Bo"}}');

    const e = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(e.status).toBe("draft");
    expect(e.body.value).toContain('::quote-card{author="Ada"}');
    expect(e.fields).toEqual({ aside: '::quote-card{author="Field"}', count: 3 });
    const s = (await store.getSite(site.id)) as Site;
    expect(JSON.stringify(s.chrome?.footer?.region)).toContain('"component":"quote-card"');
    expect(s.publishedSnapshotId).toBe(published);

    const after = await store.listSnapshots(site.id);
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]?.id).toBe(r.snapshotId);
    expect(after[0]?.metadata).toEqual({ "cloudhal.migration": BLOCK_RENAME_MIGRATION });
    expect(after[0]?.label).toBe("blocks rename ch-quote → quote-card");

    // Nothing is left to rename: a second run writes nothing and takes no snapshot.
    const again = await renameBlockType(store, site.id, {
      from: "ch-quote",
      to: "quote-card",
      actor,
    });
    expect(again).toMatchObject({ done: true, written: 0 });
    expect(again.snapshotId).toBeUndefined();
    expect(await store.listSnapshots(site.id)).toHaveLength(after.length);
  });

  it("resumes over budgets and snapshots once at the end", async () => {
    const before = (await store.listSnapshots(site.id)).length;
    const first = await renameBlockType(store, site.id, {
      from: "ch-quote",
      to: "quote-card",
      actor,
      budget: { nodes: 2 },
    });
    expect(first).toMatchObject({ done: false, written: 2 });
    expect(first.snapshotId).toBeUndefined();
    const last = await renameBlockType(store, site.id, {
      from: "ch-quote",
      to: "quote-card",
      actor,
      continued: true,
      budget: { nodes: 2 },
    });
    expect(last).toMatchObject({ done: true, written: 1 });
    expect(last.snapshotId).toBeDefined();
    expect(await store.listSnapshots(site.id)).toHaveLength(before + 1);
  });

  it("skips a node another writer changed and reports it", async () => {
    const real = store.updatePage.bind(store);
    vi.spyOn(store, "updatePage").mockImplementationOnce(async (p, o) => {
      const fresh = (await store.getPage(p.id)) as Page;
      await real({ ...fresh, title: "Edited meanwhile" }, o);
      return real(p, o);
    });
    const r = await renameBlockType(store, site.id, { from: "ch-quote", to: "quote-card", actor });
    expect(r.written).toBe(2);
    expect(r.skipped).toEqual([{ nodeId: page.id, reason: expect.stringMatching(/expected rev/) }]);
    expect((await store.getPage(page.id))?.sections[0]).toMatchObject({ type: "ch-quote" });
  });

  it("refuses built-ins, primitives, reserved targets and names the theme lacks", async () => {
    const refused = (from: string, to: string) =>
      renameBlockType(store, site.id, { from, to, actor }).catch((e) => e.code);
    expect(await refused("callout", "quote-card")).toBe("block_rename_refused");
    expect(await refused("ch-quote", "faq")).toBe("block_rename_refused");
    expect(await refused("Text", "quote-card")).toBe("block_rename_refused");
    expect(await refused("quote-card", "ch-quote")).toBe("block_rename_refused");
    expect(await refused("ch-quote", "testimonial")).toBe("block_rename_refused");
  });
});
