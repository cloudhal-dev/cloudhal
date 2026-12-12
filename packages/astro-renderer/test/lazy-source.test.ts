/**
 * RFC-0059 phase 2b (#675) in the renderer, forced lazy (`lazyBodyBytes: 0`): a snapshot source
 * lists entries from index records and reads an entry's body by hash only when a route needs it;
 * a missing index is rebuilt from the render packs and written back after the first load; a query
 * on a field the index left out reads bodies, and past the allowance answers
 * `needsPerson: "index_field_missing"`; health (resolving), `search.json` (the site node) and media
 * (the index) read no render packs and, but for the site node, no `nodes/` body.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  BODY_READS_PER_REQUEST,
  globalBodyKey,
  nodeBodyKey,
  packCache,
  SiteGraphStore,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { entryReadingMinutes } from "../src/kit.ts";
import { queryBodies } from "../src/lazy-bodies.ts";
import { IndexFieldMissingError, recordEntry, recordOf } from "../src/lazy-entries.ts";
import { SiteResolver } from "../src/resolver.ts";
import { siteOnly } from "../src/site-only.ts";
import { SnapshotSource } from "../src/source.ts";

const actor = { kind: "human" as const, id: "user_lazysrc001" };

class CountingBlobs extends MemoryBlobStore {
  gets: string[] = [];
  puts: string[] = [];
  override async get(key: string) {
    this.gets.push(key);
    return super.get(key);
  }
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts.push(args[0]);
    return super.put(...args);
  }
}

const under = (blobs: CountingBlobs, prefix: string) =>
  blobs.gets.filter((k) => k.startsWith(prefix) && !k.endsWith("groups.json"));

async function setup() {
  const blobs = new CountingBlobs();
  const store = new SiteGraphStore({ sql: await BetterSqlite3Driver.open(":memory:"), blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Lazy", slug: "lazy" });
  const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
  await store.publish((await store.getSite(site.id)) as Site, snap.id);
  const tasks: Promise<unknown>[] = [];
  const resolver = new SiteResolver({
    store,
    siteId: site.id,
    pointerTtlMs: 0,
    lazyBodyBytes: 0,
    persistBundle: (t) => tasks.push(t),
  });
  return { blobs, store, site, snap, resolver, tasks };
}

async function published(resolver: SiteResolver) {
  const r = await resolver.resolve(new Request("https://lazy.example/"));
  if (r.kind !== "published") throw new Error(r.kind);
  return r.source;
}

const SITE_ID = "site_lazysrc0001";

describe("lazy snapshot source (RFC-0059 2b)", () => {
  beforeEach(() => packCache.clear());

  it("lists records, reads an entry page's body by hash, and writes the rebuilt index back", async () => {
    const { blobs, store, site, resolver, tasks } = await setup();
    blobs.gets = [];
    const source = await published(resolver);
    expect(await source.lazy()).toBe(true);
    // no index packs yet: rebuilt from the render packs, never node by node
    expect(under(blobs, "packs/").length).toBeGreaterThan(0);
    expect(under(blobs, "nodes/")).toEqual([]);
    const listed = await source.entries("posts");
    expect(listed.length).toBeGreaterThan(0);
    const card = listed[0] as ContentEntry;
    expect(card.body.value).toBe("");
    expect(recordOf(card)).toBeDefined();
    expect(entryReadingMinutes(card)).toBeGreaterThanOrEqual(1);

    blobs.gets = [];
    const full = await source.entryBySlug("posts", card.slug);
    const stored = (await store.listContentEntries(site.id, "posts")).find((e) => e.id === card.id);
    expect(full?.body).toEqual(stored?.body);
    expect(recordOf(full as ContentEntry)).toBeUndefined();
    expect(under(blobs, "nodes/")).toHaveLength(1);
    expect((await source.entryBodies([card]))[0]?.body).toEqual(stored?.body);

    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect(blobs.puts.some((k) => k.startsWith("index/"))).toBe(true);
    // a cold isolate now reads the index packs: no render pack, no body
    packCache.clear();
    blobs.gets = [];
    const fresh = await SnapshotSource.open(store, source.snapshot.id, { lazyBodyBytes: 0 });
    expect((await fresh.entries("posts")).length).toBe(listed.length);
    expect(under(blobs, "packs/")).toEqual([]);
    expect(under(blobs, "nodes/")).toEqual([]);
    expect(under(blobs, "index/").length).toBeGreaterThan(0);
  });

  it("health, search.json and media load no render pack and no entry body", async () => {
    const { blobs, resolver, site } = await setup();
    // health: resolving reads the pointer and the header only
    blobs.gets = [];
    const source = await published(resolver);
    expect(blobs.gets.filter((k) => !k.endsWith("groups.json"))).toEqual([]);
    // search.json: the site node alone (one body)
    expect((await siteOnly(source)).id).toBe(site.id);
    expect(under(blobs, "nodes/")).toHaveLength(1);
    expect(under(blobs, "packs/")).toEqual([]);
    expect(under(blobs, "index/")).toEqual([]);
    // media: the index only
    blobs.gets = [];
    const assets = await source.assets();
    for (const a of assets.slice(0, 1))
      expect((await source.assetByPrefix(a.sha256.slice(0, 16)))?.id).toBe(a.id);
    expect(under(blobs, "nodes/")).toEqual([]);
  });
});

describe("queries on fields the index left out (RFC-0059 decision 4)", () => {
  beforeEach(() => packCache.clear());
  const long = "z".repeat(400);

  async function records(n: number) {
    const blobs = new MemoryBlobStore();
    const out: ContentEntry[] = [];
    for (let i = 0; i < n; i++) {
      const hash = i.toString(16).padStart(64, "0");
      const full = {
        id: `entry_q${String(i).padStart(7, "0")}`,
        collection: "posts",
        fields: { long },
        body: { format: "markdown", value: "x" },
      } as unknown as ContentEntry;
      await blobs.put(`nodes/${hash}.json`, new TextEncoder().encode(JSON.stringify(full)));
      const entry: ContentEntry = { ...full, fields: {}, body: { format: "markdown", value: "" } };
      out.push(recordEntry({ entry, minutes: 1, omitted: ["fields.long"] }, hash));
    }
    return { blobs, entries: out };
  }

  it("reads the bodies of records that left a queried field out", async () => {
    const { blobs, entries } = await records(3);
    const q = { collection: "posts", where: [{ field: "long", op: "set" as const }] };
    const read = await queryBodies(blobs, q, {
      siteId: SITE_ID,
      candidates: entries,
      published: [],
    });
    expect(read.upgraded).toHaveLength(3);
    expect(read.candidates.map((e) => e.fields.long)).toEqual([long, long, long]);
    const untouched = await queryBodies(
      blobs,
      { collection: "posts" },
      {
        siteId: SITE_ID,
        candidates: entries,
        published: [],
      },
    );
    expect(untouched.upgraded).toEqual([]);
  });

  it("finds bodies stored only under the site's key (RFC-0059 §4.3)", async () => {
    const { blobs, entries } = await records(2);
    for (const e of entries) {
      const hash = recordOf(e)?.hash as string;
      const bytes = await blobs.get(globalBodyKey(hash));
      await blobs.put(nodeBodyKey(SITE_ID, hash), bytes as Uint8Array);
      await blobs.delete(globalBodyKey(hash));
    }
    const q = { collection: "posts", where: [{ field: "long", op: "set" as const }] };
    const read = await queryBodies(blobs, q, {
      siteId: SITE_ID,
      candidates: entries,
      published: [],
    });
    expect(read.candidates.map((e) => e.fields.long)).toEqual([long, long]);
  });

  it("answers needsPerson: index_field_missing past the request's read allowance", async () => {
    const { blobs, entries } = await records(BODY_READS_PER_REQUEST + 1);
    const q = { collection: "posts", orderBy: { field: "long", direction: "asc" as const } };
    const error = await queryBodies(blobs, q, {
      siteId: SITE_ID,
      candidates: entries,
      published: [],
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IndexFieldMissingError);
    expect((error as IndexFieldMissingError).needsPerson).toBe("index_field_missing");
    expect((error as IndexFieldMissingError).fields).toEqual(["fields.long"]);
  });
});
