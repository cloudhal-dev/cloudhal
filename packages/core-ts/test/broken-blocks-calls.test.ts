/**
 * #924: one `repair_blocks` call stays inside the 1,000 calls to D1 and R2 an invocation has on
 * Workers Free, whatever the caller asks for, and a partial answer says how to go on.
 */
import type { Actor, Page, Section, Site } from "@cloudhal/core-contracts";
import {
  type BlobStore,
  MemoryBlobStore,
  type SqlDriver,
  type SqlStatement,
} from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { type BlockType, createBlockRegistry } from "../src/blocks.ts";
import { nodeHash } from "../src/hash.ts";
import { ID_PREFIX, newId } from "../src/ids.ts";
import {
  BROKEN_BLOCKS_MAX_IDS,
  BROKEN_BLOCKS_PAGE_LIMIT,
  listBrokenBlocks,
  REPAIR_BLOCKS_MAX_WRITES,
  repairBrokenBlocks,
  SiteGraphStore,
  seedStarterSite,
} from "../src/index.ts";

const FREE_CALLS = 1000;
/** What the request around the repair may add: sign-in, policy, approval, run and audit rows. */
const REQUEST_CALLS = 100;
const actor: Actor = { kind: "agent", id: "agt_repaircalls1", name: "repair" };

/** `target`, counting the calls to `methods` (a batch is one). */
function counted<T extends object>(
  target: T,
  methods: readonly string[],
  count: { calls: number },
) {
  return new Proxy(target, {
    get(t, name) {
      const value = Reflect.get(t, name, t) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (methods.includes(name as string)) count.calls++;
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}
const SQL = ["get", "all", "run", "batch", "exec"];
const BLOBS = ["get", "getStream", "head", "put", "putStream", "delete", "list"];

const notice: BlockType = {
  name: "notice",
  title: "Notice",
  where: ["section"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", maxLength: 80 } },
  },
  example: { props: { text: "Hello" } },
};
/** `tone` is a setting the theme no longer has: the repair deletes it. */
const broken = { id: "sec_notice000001", kind: "component", type: "notice" } as const;
const BROKEN = { ...broken, props: { text: "Hi", tone: "loud" } } as Section;
const HEALTHY = { ...broken, props: { text: "Hi" } } as Section;

type Shape = (i: number) => Partial<Page>;
const plain: Shape = () => ({ sections: [BROKEN], status: "draft" });

/** A published site and `n` pages of `shape`, in the order a repair reads them (by id). */
async function siteWith(n: number, shape: (site: Site, store: SiteGraphStore) => Promise<Shape>) {
  const count = { calls: 0 };
  const sql = counted<SqlDriver>(await BetterSqlite3Driver.open(":memory:"), SQL, count);
  const blobs = counted<BlobStore>(new MemoryBlobStore(), BLOBS, count);
  const store = new SiteGraphStore({
    sql,
    blobs,
    blocks: createBlockRegistry([notice]),
    fieldTypes: { supported: () => true },
  });
  await store.init();
  const { id } = await seedStarterSite(store, { name: "Calls", slug: "calls" });
  const of = await shape((await store.getSite(id)) as Site, store);
  const [model] = await store.listPages(id);
  const at = new Date().toISOString();
  const inserts: SqlStatement[] = [];
  for (let i = 0; i < n; i++) {
    const page = {
      ...(model as Page),
      id: newId(ID_PREFIX.page),
      path: `/calls-${i}`,
      title: `Page ${i}`,
      createdAt: at,
      updatedAt: at,
      ...of(i),
    } as Page;
    inserts.push({
      sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'page', ?, ?, ?, ?, ?, ?)",
      params: [
        page.id,
        id,
        page.path,
        page.rev,
        await nodeHash(page),
        JSON.stringify(page),
        at,
        at,
      ],
    });
  }
  await sql.batch(inserts);
  await store.createSnapshot(id, { actor, reason: "manual" });
  count.calls = 0;
  return { count, store, siteId: id };
}

/** Repairs `n` broken pages in one call and answers the calls it made. */
async function callsFor(n: number, shape: Parameters<typeof siteWith>[1]) {
  const { count, store, siteId } = await siteWith(n, shape);
  const r = await repairBrokenBlocks(store, siteId, { actor, limit: BROKEN_BLOCKS_PAGE_LIMIT });
  const { calls } = count;
  expect(r).toMatchObject({ written: n, skipped: [], left: [] });
  return calls;
}

/**
 * Everything a page write can read besides: a file, a reference condition, a translation group, a
 * live path. (Each further list with a reference condition is one more read.)
 */
async function busy(site: Site, store: SiteGraphStore): Promise<Shape> {
  await store.updateSite({
    ...site,
    locales: ["en", "tr"],
    collections: {
      ...site.collections,
      places: {},
      events: {
        fields: [
          {
            key: "venue",
            type: "reference",
            labels: { en: { label: "Venue" } },
            localized: false,
            collections: ["places"],
          },
        ],
      },
    },
  } as Site);
  const { asset } = await store.createAsset({
    siteId: site.id,
    kind: "image",
    mediaType: "image/png",
    image: { width: 1, height: 1 },
    bytes: 10,
    sha256: "a".repeat(64),
    slug: "photo",
    status: "active",
    uploadedBy: actor,
    source: { kind: "link" },
    storage: { kind: "external", url: "https://example.com/a.png", checksum: "declared" },
  });
  const image = { assetId: asset.id, src: "https://example.com/a.png", alt: "A photo" };
  const translation = (group: string) => {
    const source = { id: group, locale: "en", rev: 1, hash: "b".repeat(64) };
    return { group, method: "human" as const, source };
  };
  return () => ({
    status: "published",
    locale: "tr",
    translation: translation(newId(ID_PREFIX.page)),
    sections: [
      BROKEN,
      { id: "sec_image0000001", kind: "image", image },
      {
        id: "sec_list00000001",
        kind: "contentList",
        collection: "events",
        limit: 3,
        sort: "newest",
        where: [{ field: "venue", op: "eq", value: "entry_venue000001" }],
      },
    ],
  });
}

describe("repair_blocks inside one Workers Free request (#924)", () => {
  it("counts the calls per repaired page, and the most one call writes leaves room to spare", async () => {
    const cost = async (shape: Parameters<typeof siteWith>[1]) => {
      const [ten, twenty] = [await callsFor(10, shape), await callsFor(20, shape)];
      return { page: (twenty - ten) / 10, fixed: 2 * ten - twenty };
    };
    const small = await cost(async () => plain);
    const large = await cost(busy);
    // `REPAIR_BLOCKS_MAX_WRITES`'s comment names these two: change them together.
    expect(small.page).toBeLessThanOrEqual(8);
    expect(large.page).toBeLessThanOrEqual(11);
    // A page may cost half as much again (live rooms, more reference lists) and still fit.
    const most = large.fixed + REPAIR_BLOCKS_MAX_WRITES * large.page * 1.5;
    expect(most + REQUEST_CALLS).toBeLessThan(FREE_CALLS);
    // Named nodes have no cursor, so they must always fit one call.
    expect(BROKEN_BLOCKS_MAX_IDS).toBeLessThanOrEqual(REPAIR_BLOCKS_MAX_WRITES);
  });

  it("asked for more, repairs a part, says where to go on, and finishes in the next calls", async () => {
    const total = 2 * REPAIR_BLOCKS_MAX_WRITES + 20;
    // One page in three is healthy: it costs no write.
    const { count, store, siteId } = await siteWith(total * 1.5, async () => (i) => ({
      ...plain(i),
      sections: [i % 3 === 0 ? HEALTHY : BROKEN],
    }));
    const rev = (await store.listPages(siteId))[1]?.rev as number;
    const dry = await repairBrokenBlocks(store, siteId, { actor, limit: 200, dryRun: true });
    expect(dry.repaired).toHaveLength(total);
    expect(dry.nextCursor).toBeUndefined();

    const written: string[] = [];
    const calls: number[] = [];
    let scanned = 0;
    let cursor: string | undefined;
    do {
      count.calls = 0;
      const r = await repairBrokenBlocks(store, siteId, { actor, limit: 200, cursor });
      calls.push(count.calls);
      written.push(...r.repaired.map((n) => n.nodeId));
      scanned += r.scanned;
      cursor = r.nextCursor;
      expect(r).toMatchObject({ written: r.repaired.length, skipped: [], left: [] });
      // What the answer names is written and in its snapshot; every other page is untouched.
      const done = new Set(written);
      const pages = await store.listPages(siteId);
      const refs = new Map(
        (await store.getSnapshot(r.snapshotId as string))?.nodes.map((n) => [n.id, n.rev]),
      );
      for (const p of pages.filter((x) => x.path.startsWith("/calls-"))) {
        expect(p.rev).toBe(done.has(p.id) ? rev + 1 : rev);
        expect(refs.get(p.id)).toBe(p.rev);
      }
      expect(scanned < r.nodes).toBe(cursor !== undefined);
    } while (cursor);

    expect(calls).toHaveLength(3);
    expect(Math.max(...calls)).toBeLessThan(FREE_CALLS / 2);
    expect(new Set(written).size).toBe(total);
    expect(written).toHaveLength(total);
    expect((await listBrokenBlocks(store, siteId, { limit: 200 })).blocks).toEqual([]);
  });

  it("needs no second call when only healthy nodes follow its last write", async () => {
    const { store, siteId } = await siteWith(REPAIR_BLOCKS_MAX_WRITES, async () => plain);
    const r = await repairBrokenBlocks(store, siteId, { actor });
    expect(r).toMatchObject({ written: REPAIR_BLOCKS_MAX_WRITES, scanned: r.nodes });
    expect(r.nextCursor).toBeUndefined();
  });

  it("counts a refused write too, and passes the node over", async () => {
    // A locale the site does not have: the store refuses each page after its reads.
    const { count, store, siteId } = await siteWith(
      REPAIR_BLOCKS_MAX_WRITES + 5,
      async () => () => ({
        sections: [BROKEN],
        locale: "tr",
      }),
    );
    const first = await repairBrokenBlocks(store, siteId, { actor, limit: 200 });
    expect(count.calls).toBeLessThan(FREE_CALLS / 2);
    expect(first.skipped).toHaveLength(REPAIR_BLOCKS_MAX_WRITES);
    expect(first).toMatchObject({ written: 0, repaired: [] });
    expect(first.snapshotId).toBeUndefined();
    const { nextCursor: cursor } = first;
    const second = await repairBrokenBlocks(store, siteId, { actor, limit: 200, cursor });
    expect(second.skipped).toHaveLength(5);
    expect(second.nextCursor).toBeUndefined();
  });
});
