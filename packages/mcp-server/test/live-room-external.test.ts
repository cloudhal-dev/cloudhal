/**
 * RFC-0058 §5 (phase C5): writes that did not go through a node's live room, as a Durable Object
 * runs the room (`log` durability, the clock moved by hand). The store tells the room before the
 * write (`yieldTo`) and after its commit (`fold`); the room's own checkpoints are never told back.
 */
import type {
  Actor,
  ContentEntry,
  LiveActor,
  LiveNotice,
  LivePatchFrame,
  Page,
  Section,
  SurfaceSection,
  Term,
} from "@cloudhal/core-contracts";
import {
  ConflictError,
  exportSite,
  importSite,
  type LiveObserver,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
  tellChangedNodes,
} from "@cloudhal/core-ts";
import { Coordination, PresenceRoom, valueHash } from "@cloudhal/core-ts/live";
import { ReleaseService, runScheduledTick } from "@cloudhal/core-ts/releases";
import { CATALOG_SUPPORTED, type PatchOp } from "@cloudhal/core-ts/surfaces";
import { TICK_BUDGETS } from "@cloudhal/schedules";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  changedFrames,
  fieldFrames,
  fieldSetInRoom,
  pageFrames,
  patchInRoom,
  RoomWrites,
} from "../src/live-room.ts";
import { memoryLog } from "./live-room-fixture.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_roomext0001",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const OLIVE: Actor = { kind: "human", id: "user_roomext0002", name: "Olive" };
const OPERATOR: Actor = { kind: "system", id: "sys_operator", name: "Operator" };

const stack = (id: string, texts: string[]): Section =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map((text, i) => ({ id: `h${i}`, component: "Heading", props: { text, level: 2 } })),
    ],
  }) as Section;

const setText = (section: number, index: number, value: string): PatchOp => ({
  op: "replace",
  path: `/sections/${section}/components/${index + 1}/props/text`,
  value,
});

const textOf = (page: Page, section: number, id: string): unknown =>
  (page.sections[section] as SurfaceSection).components.find((c) => c.id === id)?.props?.text;

/** `page` with heading `h<index>` of `section` set to `text` (an old client's whole save). */
function edited(page: Page, section: number, index: number, text: string): Page {
  const next = structuredClone(page);
  const heading = (next.sections[section] as SurfaceSection).components[index + 1] as {
    props: Record<string, unknown>;
  };
  heading.props = { ...heading.props, text };
  return next;
}

describe("writes outside a live room (C5)", () => {
  let sql: BetterSqlite3Driver;
  let blobs: MemoryBlobStore;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let siteId: string;
  let skew = 0;
  const now = () => Date.now() + skew;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    blobs = new MemoryBlobStore();
    options = { sql, blobs, catalog: CATALOG_SUPPORTED };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Outside", slug: "outside" })).id;
    skew = 0;
  });

  /**
   * A room on `node`, and a store whose writes tell it (the runtime's observer, without the
   * level check). The room is opened with that observer too, as the runtimes do: its own
   * checkpoints must not call it.
   */
  function room(node: { kind: "page" | "entry"; id: string }) {
    const calls: string[] = [];
    let writes: RoomWrites | undefined;
    const observer: LiveObserver = {
      async beforeWrite(intent) {
        calls.push("before");
        return (await (writes as RoomWrites).external.yieldTo({ next: intent.next })).live;
      },
      async nodeChanged(change) {
        calls.push("changed");
        const { rev, actor, via } = change;
        return (await (writes as RoomWrites).external.fold({ rev, actor, via })).notices;
      },
    };
    const observed = { ...options, live: observer };
    writes = new RoomWrites({
      siteId,
      node,
      store: observed,
      storage: memoryLog().storage,
      durability: "log",
      now,
      wake: () => {},
    });
    const presence = new PresenceRoom({ siteId, node, now });
    const coord = new Coordination({ siteId, node, now, nextSeq: () => presence.nextSeq() });
    const side = { room: presence, coord, writes, at: { siteId, node } };
    const sender = { actor: ADA, connId: "conn-ada", access: "edit" as const, coordination: true };
    const patch = (rev: number, ops: PatchOp[]) =>
      patchInRoom(side, { ...sender, formsWrite: false }, {
        schemaVersion: 1,
        kind: "patch",
        rev,
        ops,
        clientId: "tab-Ada",
        batchId: `tab-Ada:${crypto.randomUUID()}`,
      } as LivePatchFrame);
    const set = async (field: string, value: unknown, base: unknown) =>
      fieldSetInRoom(side, sender, {
        schemaVersion: 1,
        kind: "fieldSet",
        field,
        value,
        baseHash: await valueHash(base),
      });
    const next = () => presence.nextSeq();
    /** The next batch, as a runtime sends it: `changed` first, then fields, then patches. */
    const batch = () => {
      writes.flushFields();
      return [
        ...changedFrames(writes, next),
        ...fieldFrames(writes, next),
        ...pageFrames(writes, next),
      ];
    };
    const checkpoint = async () => {
      skew += 2_100;
      await writes.tick();
    };
    const outside = new SiteGraphStore(observed);
    return { writes, calls, observer, outside, patch, set, batch, checkpoint };
  }

  async function newPage(): Promise<Page> {
    const site = await store.getSite(siteId);
    if (!site) throw new Error("no site");
    const dee = { kind: "human" as const, id: "user_roomext0009", name: "Dee" };
    const { page } = await store.createPage(
      site,
      {
        siteId,
        path: "/outside",
        title: "Outside",
        locale: "en",
        status: "draft",
        sections: [stack("sec_roomexta001", ["A0", "A1"]), stack("sec_roomextb001", ["B0"])],
      },
      { writer: { actor: dee, via: "studio" } },
    );
    return page;
  }

  async function newEntry(over: Partial<ContentEntry> = {}): Promise<ContentEntry> {
    const dee = { kind: "human" as const, id: "user_roomext0009", name: "Dee" };
    return store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "outside",
        locale: "en",
        status: "draft",
        title: "Outside",
        summary: "Before.",
        body: { format: "markdown", value: "One.\n" },
        fields: {},
        tags: [],
        author: dee,
        ...over,
      },
      { writer: { actor: dee, via: "studio" } },
    );
  }

  it("folds a whole-page save that bypassed the room: changed first, the room's patch kept", async () => {
    const page = await newPage();
    const r = room({ kind: "page", id: page.id });
    await r.writes.ready();
    expect(await r.patch(0, [setText(1, 0, "B0 by Ada")])).toBeUndefined();
    // An API key saves the stored page (Ada's patch is not in it yet) with another heading.
    const saved = await r.outside.updatePage(edited(page, 0, 0, "A0 by Olive"), {
      writer: { actor: OLIVE, via: "api" },
    });
    expect(saved.rev).toBe(page.rev + 1);
    expect(r.calls).toEqual(["before", "changed"]);
    const frames = r.batch();
    expect(frames.map((f) => f.kind)).toEqual(["changed", "pagePatched", "pagePatched"]);
    expect(frames[0]).toMatchObject({
      rev: page.rev + 1,
      actor: { id: OLIVE.id, name: "Olive" },
      via: "api",
      changed: [
        { siteId, node: { kind: "page", id: page.id }, pointer: "/sections/0/components/1" },
      ],
    });
    // Ada's patch, then Olive's change as the draft's next version, by Olive.
    const patched = frames.slice(1) as { rev: number; actor: { id: string } }[];
    expect(patched.map((f) => [f.rev, f.actor.id])).toEqual([
      [1, ADA.id],
      [2, OLIVE.id],
    ]);
    const draft = r.writes.pages.draft as Page;
    expect([textOf(draft, 0, "h0"), textOf(draft, 1, "h0")]).toEqual(["A0 by Olive", "B0 by Ada"]);
    // The room's checkpoint keeps both, and is never told back to the room.
    await r.checkpoint();
    const stored = (await store.getPage(page.id)) as Page;
    expect([textOf(stored, 0, "h0"), textOf(stored, 1, "h0")]).toEqual([
      "A0 by Olive",
      "B0 by Ada",
    ]);
    expect(stored.rev).toBe(page.rev + 2);
    expect(r.calls).toEqual(["before", "changed"]);
    expect(r.batch().some((f) => f.kind === "changed")).toBe(false);
  });

  it("checkpoints first when a write touches unsaved ops: the write gets the usual 409", async () => {
    const page = await newPage();
    const r = room({ kind: "page", id: page.id });
    await r.writes.ready();
    expect(await r.patch(0, [setText(0, 0, "A0 by Ada")])).toBeUndefined();
    // Same section, another heading: the room's section changed and is not stored yet.
    await expect(
      r.outside.updatePage(edited(page, 0, 1, "A1 by Olive"), {
        writer: { actor: OLIVE, via: "api" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    const stored = (await store.getPage(page.id)) as Page;
    expect(stored.rev).toBe(page.rev + 1);
    expect([textOf(stored, 0, "h0"), textOf(stored, 0, "h1")]).toEqual(["A0 by Ada", "A1"]);
    // The writer reads again and saves on top: no 409 now, and the room takes it.
    await r.outside.updatePage(edited(stored, 0, 1, "A1 by Olive"), {
      writer: { actor: OLIVE, via: "api" },
    });
    expect(r.calls).toEqual(["before", "before", "changed"]);
    const draft = r.writes.pages.draft as Page;
    expect([textOf(draft, 0, "h0"), textOf(draft, 0, "h1")]).toEqual(["A0 by Ada", "A1 by Olive"]);
  });

  it("merges an entry write: a field only it changed is taken, one both changed keeps the room's", async () => {
    const entry = await newEntry();
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("title", "Title by Ada", "Outside")).toBeUndefined();
    const notices: LiveNotice[] = [];
    await r.outside.updateContentEntry(
      { ...entry, title: "Title by Olive", summary: "Summary by Olive." },
      { writer: { actor: OLIVE, via: "api" }, onLive: (n) => notices.push(...n) },
    );
    expect(notices).toEqual([{ code: "merged_live", fields: ["title"] }]);
    const frames = r.batch();
    expect(frames[0]).toMatchObject({ kind: "changed", via: "api", actor: { id: OLIVE.id } });
    expect((frames[0] as { changed: { field?: string }[] }).changed.map((c) => c.field)).toEqual([
      "summary",
      "title",
    ]);
    const delta = frames.find((f) => f.kind === "fieldDelta") as {
      fields: { field: string; value: unknown; actor: { id: string } }[];
    };
    expect(delta.fields.map((f) => [f.field, f.value, f.actor.id])).toEqual(
      expect.arrayContaining([
        ["title", "Title by Ada", ADA.id],
        ["summary", "Summary by Olive.", OLIVE.id],
      ]),
    );
    // The room's value wins at its next checkpoint; the store's other field stays.
    await r.checkpoint();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Title by Ada",
      summary: "Summary by Olive.",
    });
    expect(r.calls).toEqual(["before", "changed"]);
  });

  it("folds an import that rewrote a live entry, in both merge cases", async () => {
    const entry = await newEntry();
    // The same site elsewhere, its entry edited there: the bundle `cloudhal push` would send.
    const b = { sql: await BetterSqlite3Driver.open(":memory:"), blobs: new MemoryBlobStore() };
    await migrate(b.sql, migrations);
    await importSite(b, await exportSite({ sql, blobs }, siteId), { mode: "bootstrap" });
    const there = new SiteGraphStore({ ...b, catalog: CATALOG_SUPPORTED });
    const copy = (await there.getContentEntry(entry.id)) as ContentEntry;
    await there.updateContentEntry(
      { ...copy, title: "Title from the push", summary: "Summary from the push." },
      { writer: { actor: OPERATOR, via: "import" } },
    );
    const bundle = await exportSite(b, siteId);
    // Here, Ada changes the title in the room (not stored yet); then the push lands.
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("title", "Title by Ada", "Outside")).toBeUndefined();
    const before = await store.currentNodeRefs(siteId);
    await importSite({ sql, blobs }, bundle, { mode: "replace", published: "target" });
    const told = await tellChangedNodes(r.outside, {
      siteId,
      before,
      after: await store.currentNodeRefs(siteId),
      actor: OPERATOR,
      via: "import",
    });
    expect(told).toBe(1);
    expect(r.calls).toEqual(["changed"]);
    const frames = r.batch();
    expect(frames[0]).toMatchObject({ kind: "changed", via: "import", actor: { id: OPERATOR.id } });
    await r.checkpoint();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Title by Ada",
      summary: "Summary from the push.",
    });
  });

  it("leaves a room that holds nothing of the node alone, and a write no room holds", async () => {
    const entry = await newEntry();
    const r = room({ kind: "entry", id: entry.id });
    // Never loaded: nothing to fold, and the store skips the after-call.
    await r.outside.updateContentEntry(
      { ...entry, summary: "Quiet." },
      { writer: { actor: OLIVE, via: "api" } },
    );
    expect(r.calls).toEqual(["before"]);
    expect(r.batch()).toEqual([]);
  });
  /** A tag term of the starter site. */
  async function tagTerm(slug: string): Promise<Term> {
    const taxonomyId = (await store.getTaxonomyByKey(siteId, "tag"))?.id as string;
    return store.createTerm({
      siteId,
      taxonomyId,
      slug,
      status: "active",
      visibility: "public",
      labels: { en: { name: slug } },
    });
  }

  it("folds a term merge into the room (#625): changed first, the room's unsaved title kept", async () => {
    const [news, world] = [await tagTerm("room-news"), await tagTerm("room-world")];
    const entry = await newEntry({ terms: { tag: { ids: [world.id] } } });
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("title", "Title by Ada", "Outside")).toBeUndefined();
    expect((await r.outside.mergeTerms([world], news)).entries).toBe(1);
    expect(r.calls).toEqual(["before", "changed"]);
    const frames = r.batch();
    expect(frames[0]).toMatchObject({
      kind: "changed",
      rev: entry.rev + 1,
      via: "api",
      actor: { id: "sys_cloudhal" },
    });
    await r.checkpoint();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Title by Ada",
      terms: { tag: { ids: [news.id] } },
      rev: entry.rev + 2,
    });
  });

  it("folds a term retirement into the room (#625)", async () => {
    const [news, world] = [await tagTerm("room-news"), await tagTerm("room-world")];
    const entry = await newEntry({ terms: { tag: { ids: [news.id, world.id] } } });
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("summary", "Summary by Ada.", "Before.")).toBeUndefined();
    await r.outside.retireTerm(world);
    expect(r.calls).toEqual(["before", "changed"]);
    expect(r.batch()[0]).toMatchObject({ kind: "changed", rev: entry.rev + 1 });
    await r.checkpoint();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      summary: "Summary by Ada.",
      terms: { tag: { ids: [news.id] } },
    });
  });

  it("folds the tags migration into the room (#625): the room's unsaved summary kept", async () => {
    // A site from before taxonomies: its entries keep their `tags` until the migration.
    siteId = (
      await store.createSite({
        projectId: "proj_01HZX8K3Q9AB",
        name: "Old",
        slug: "old",
        defaultLocale: "en",
        locales: ["en"],
        domains: [],
        pageIds: [],
        theme: { name: "blog" },
      })
    ).id;
    const entry = await newEntry({ tags: ["room-legacy"] });
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("summary", "Summary by Ada.", "Before.")).toBeUndefined();
    const result = await r.outside.migrateTagsToTerms(siteId, OPERATOR);
    expect(result).toMatchObject({ entries: 1, skipped: [] });
    expect(r.calls).toEqual(["before", "changed"]);
    expect(r.batch()[0]).toMatchObject({
      kind: "changed",
      rev: entry.rev + 1,
      via: "api",
      actor: { id: OPERATOR.id },
    });
    await r.checkpoint();
    const stored = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(stored).toMatchObject({ summary: "Summary by Ada.", tags: [] });
    expect(stored.terms?.tag?.ids).toHaveLength(1);
  });

  it("a release's apply writes no draft (#625): nothing to tell, and the room's checkpoint lands", async () => {
    const [category] = await store.listTerms(siteId, { taxonomy: "category" });
    const primary = category?.id as string;
    const entry = await newEntry({
      status: "published",
      slug: "released",
      terms: { category: { ids: [primary], primary } },
    });
    const r = room({ kind: "entry", id: entry.id });
    expect(await r.set("title", "Title by Ada", "Outside")).toBeUndefined();
    // The release runs an hour after it is scheduled; the tick's clock is set by hand.
    const t0 = Date.now();
    const svc = new ReleaseService({ graph: r.outside, now: () => new Date(t0) });
    const { release } = await svc.create({
      siteId,
      set: [entry.id],
      createdBy: OLIVE,
      when: { at: new Date(t0 + 3_600_000).toISOString() },
    });
    await svc.schedule(siteId, release.id, {
      expectedRev: release.rev,
      approval: {
        kind: "person",
        by: { id: OLIVE.id, name: "Olive" },
        at: new Date(t0).toISOString(),
      },
    });
    const report = await runScheduledTick({
      sql,
      blobs,
      now: new Date(t0 + 3_660_000),
      trigger: "cron",
      wake: "minute",
      budget: TICK_BUDGETS.free,
      graph: { catalog: CATALOG_SUPPORTED, live: r.observer },
    });
    expect(report).toMatchObject({ ran: 1, failed: 0 });
    const site = await store.getSite(siteId);
    const live = await store.getSnapshot(site?.publishedSnapshotId as string);
    expect(live?.nodes.some((n) => n.id === entry.id)).toBe(true);
    // The entry's row is as it was: no room is asked or told, and none needs to be.
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev);
    expect(r.calls).toEqual([]);
    expect(r.batch().some((f) => f.kind === "changed")).toBe(false);
    await r.checkpoint();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Title by Ada",
      rev: entry.rev + 1,
    });
  });
});
