/**
 * RFC-0059 phase 2b (#675): index packs and entry bodies by hash, on better-sqlite3. The record
 * rule (§3's fields always kept, other values by size, the 4 KiB cap); a publish's index write of
 * only the groups that changed; a corrupt index pack counting as missing; a missing group rebuilt
 * from the render packs and written back with the pointer's index cut; bodies by hash through the
 * isolate's cache and the edge cache; and the shared cache dropping bodies before packs. #762's
 * scopes: a locale reads only its records, a de edit keeps en's and fr's packs, a translation
 * group's members come from one `routes` group, and a missing scope pack is rebuilt.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  BundleBudgetError,
  bodyCacheKey,
  bodyReads,
  entryRecord,
  INDEX_FIELDS,
  indexBytes,
  indexKey,
  isEntryRecord,
  nodeHash,
  PACK_KINDS,
  PackCache,
  packCache,
  packGroups,
  packsNamedBy,
  persistIndex,
  RECORD_MAX_BYTES,
  readBodies,
  readLayout,
  readSnapshotIndex,
  ScopedIndex,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
  writeLayout,
  writeScopedIndex,
  writeSnapshotIndex,
} from "../src/index.ts";

const actor = { kind: "human" as const, id: "user_pkindex001" };

class CountingBlobs extends MemoryBlobStore {
  puts: string[] = [];
  gets: string[] = [];
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts.push(args[0]);
    return super.put(...args);
  }
  override async get(key: string) {
    this.gets.push(key);
    return super.get(key);
  }
}

const entry = (over: Partial<ContentEntry> = {}): ContentEntry =>
  ({
    schemaVersion: 1,
    id: "entry_abcdef01",
    siteId: "site_abcdef01",
    collection: "posts",
    slug: "a",
    locale: "en",
    status: "published",
    title: "A",
    body: { format: "markdown", value: "# A\n\nOne two three ![x](/media/x) four." },
    fields: {},
    tags: [],
    author: actor,
    rev: 1,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...over,
  }) as ContentEntry;

const SITE_ID = "site_packsidx0001";

describe("entry records (RFC-0059 §3)", () => {
  it("keeps §3's fields whatever their size, other values up to 200 bytes", () => {
    const long = "x".repeat(600);
    const r = entryRecord(
      entry({
        title: long,
        summary: long,
        fields: { short: "ok", long, list: ["a", "b"] },
        metadata: { note: long },
      }),
    );
    expect(isEntryRecord(r)).toBe(true);
    expect(r.entry.title).toBe(long);
    expect(r.entry.summary).toBe(long);
    expect(r.entry.body).toEqual({ format: "markdown", value: "" });
    expect(r.entry.fields).toEqual({ short: "ok", list: ["a", "b"] });
    expect(r.entry.metadata).toBeUndefined();
    expect(r.omitted).toEqual(["fields.long", "metadata"]);
    expect(r.minutes).toBe(1);
    for (const key of ["title", "summary", "slug", "terms", "author", "coverImage", "locale"])
      expect(INDEX_FIELDS.has(key)).toBe(true);
  });

  it("caps a record at about 4 KiB, dropping the largest values outside §3's list first", () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < 40; i++) fields[`f${String(i).padStart(2, "0")}`] = "y".repeat(100 + i);
    const r = entryRecord(entry({ fields, title: "t".repeat(3000) }));
    expect(JSON.stringify(r.entry).length).toBeLessThanOrEqual(RECORD_MAX_BYTES + 200);
    expect(r.entry.title).toHaveLength(3000);
    // the largest go first
    expect(r.omitted).toContain("fields.f39");
    expect(r.omitted).not.toContain("fields.f00");
  });

  it("counts reading time from the source and keeps the assets the body uses", () => {
    const words = "word ".repeat(460);
    const r = entryRecord(
      entry({
        body: { format: "markdown", value: `${words}\n\n![a](/media/0123456789abcdef/a.png)` },
      }),
    );
    expect(r.minutes).toBe(2);
    const html = entryRecord(
      entry({ body: { format: "html", value: `<p>${words}</p><img src="x">` } }),
    );
    expect(html.minutes).toBe(2);
  });
});

describe("index packs (RFC-0059 2b)", () => {
  beforeEach(() => packCache.clear());

  /** A starter site whose index is cut into 4 groups, published once. */
  async function setup() {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new CountingBlobs();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Index", slug: "index" });
    const ctx = { sql, blobs };
    const publish = async () => {
      const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
      await store.publish((await store.getSite(site.id)) as Site, snap.id);
      return snap;
    };
    const first = await publish();
    const leaves = (await snapshotLeaves(sql, first.id)) as Parameters<typeof indexBytes>[0];
    const bytes = leaves.reduce((n, l) => n + l.bytes, 0);
    await writeLayout(blobs, site.id, {
      g: 16,
      bytes,
      index: { g: 4, bytes: indexBytes(leaves) },
    });
    await store.writeSnapshotPacks(first); // render packs under G = 16
    return { sql, blobs, store, site, ctx, publish, first };
  }

  const indexPuts = (blobs: CountingBlobs) => blobs.puts.filter((k) => k.startsWith("index/"));

  it("writes every index group, then only the groups a publish changed", async () => {
    const { blobs, store, site, ctx, publish, first } = await setup();
    const all = (await snapshotLeaves(ctx.sql, first.id)) as Parameters<typeof packGroups>[0];
    expect(await writeSnapshotIndex(ctx, first)).toBe((await packGroups(all, 4)).length);
    blobs.puts = [];
    const post = (await store.listContentEntries(site.id, "posts"))[0] as ContentEntry;
    await store.updateContentEntry({ ...post, title: "Retitled" });
    const second = await publish();
    // the starter is far below INDEX_WRITE_BYTES: the publish itself wrote no index
    expect(indexPuts(blobs)).toEqual([]);
    const written = await writeSnapshotIndex(ctx, second, { since: first.id });
    expect(written).toBeGreaterThanOrEqual(1);
    expect(written).toBeLessThanOrEqual(2);
    expect(indexPuts(blobs)).toHaveLength(written);
    const leaves = (await snapshotLeaves(ctx.sql, second.id)) as Parameters<typeof packGroups>[0];
    const layout = await readLayout(blobs, site.id);
    const read = await readSnapshotIndex(ctx, second, { leaves, layout });
    expect(read.rebuilt.size).toBe(0);
    const loaded = second.nodes.filter((n) => PACK_KINDS.has(n.kind));
    expect(new Set(read.refs.map((r) => r.id))).toEqual(new Set(loaded.map((n) => n.id)));
    for (const ref of loaded) {
      const body = read.bodies.get(ref.hash);
      if (ref.kind === "contentEntry") {
        expect(isEntryRecord(body)).toBe(true);
        expect((body as { entry: ContentEntry }).entry.body.value).toBe("");
      } else expect(body).toEqual(await store.readSnapshotNode(ref, site.id));
    }
  });

  it("counts a corrupt index pack as missing and rebuilds it from the render packs", async () => {
    const { blobs, site, ctx, first } = await setup();
    await writeSnapshotIndex(ctx, first);
    const leaves = (await snapshotLeaves(ctx.sql, first.id)) as Parameters<typeof packGroups>[0];
    const [group] = await packGroups(leaves, 4);
    if (!group) throw new Error("no group");
    await blobs.put(indexKey(site.id, group.id), new TextEncoder().encode("{not json"));
    packCache.clear();
    blobs.gets = [];
    const layout = await readLayout(blobs, site.id);
    const read = await readSnapshotIndex(ctx, first, { leaves, layout });
    expect([...read.rebuilt.keys()]).toEqual([group.id]);
    // rebuilt from render packs, not node by node
    expect(blobs.gets.some((k) => k.startsWith("packs/") && !k.endsWith("groups.json"))).toBe(true);
    expect(blobs.gets.filter((k) => k.startsWith("nodes/"))).toEqual([]);
    blobs.puts = [];
    expect(await persistIndex(ctx, first, read)).toBe(1);
    expect(indexPuts(blobs)).toEqual([indexKey(site.id, group.id)]);
    packCache.clear();
    const again = await readSnapshotIndex(ctx, first, { leaves, layout });
    expect(again.rebuilt.size).toBe(0);
  });

  it("rebuilds every group without a pointer cut, and persists the cut", async () => {
    const { blobs, site, ctx, first } = await setup();
    const layout = await readLayout(blobs, site.id);
    await writeLayout(blobs, site.id, { g: layout?.g ?? 1, bytes: layout?.bytes ?? 0 });
    const leaves = (await snapshotLeaves(ctx.sql, first.id)) as Parameters<typeof packGroups>[0];
    const bare = await readLayout(blobs, site.id);
    expect(bare?.index).toBeUndefined();
    const read = await readSnapshotIndex(ctx, first, { leaves, layout: bare });
    expect(read.rebuilt.size).toBeGreaterThan(0);
    await persistIndex(ctx, first, read);
    expect((await readLayout(blobs, site.id))?.index).toEqual(read.cut);
  });
});

describe("bodies by hash and the shared cache", () => {
  it("reads through the cache, uses the edge cache for one body at most twice", async () => {
    const blobs = new CountingBlobs();
    const hash = "a".repeat(64);
    const other = "b".repeat(64);
    await blobs.put(`nodes/${hash}.json`, new TextEncoder().encode('{"id":"x"}'));
    await blobs.put(`nodes/${other}.json`, new TextEncoder().encode('{"id":"y"}'));
    const cache = new PackCache();
    const edgeCalls: string[] = [];
    const edge = {
      get: async (h: string) => {
        edgeCalls.push(`get ${h}`);
        return undefined;
      },
      put: (h: string) => {
        edgeCalls.push(`put ${h}`);
      },
    };
    const reads = bodyReads();
    expect(
      (await readBodies(blobs, [hash], { siteId: SITE_ID, cache, edge, reads })).get(hash),
    ).toEqual({
      id: "x",
    });
    expect(edgeCalls).toEqual([`get ${hash}`, `put ${hash}`]);
    expect(cache.get(bodyCacheKey(hash))).toBeDefined();
    await readBodies(blobs, [other], { siteId: SITE_ID, cache, edge, reads });
    expect(edgeCalls).toHaveLength(2);
    expect(reads.edge).toBe(2);
    blobs.gets = [];
    await readBodies(blobs, [hash, other], { siteId: SITE_ID, cache, reads });
    expect(blobs.gets).toEqual([]);
    await expect(
      readBodies(blobs, ["c".repeat(64)], { siteId: SITE_ID, cache, reads, maxBlobReads: 2 }),
    ).rejects.toBeInstanceOf(BundleBudgetError);
  });

  it("drops bodies before packs past the cap", () => {
    const cache = new PackCache(100);
    cache.set("pack1", new Uint8Array(40));
    cache.set(bodyCacheKey("a"), new Uint8Array(30));
    cache.set(bodyCacheKey("b"), new Uint8Array(20));
    cache.set("pack2", new Uint8Array(40));
    expect(cache.get("pack1")).toBeDefined();
    expect(cache.get(bodyCacheKey("a"))).toBeUndefined();
    expect(cache.get(bodyCacheKey("b"))).toBeDefined();
    expect(cache.bytes).toBe(100);
  });
});

describe("index scopes (#762)", () => {
  beforeEach(() => packCache.clear());

  /** A starter site over en, de and fr, three posts each language, every post translated. */
  async function scoped() {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new CountingBlobs();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Scopes", slug: "scopes" });
    await store.updateSite({ ...site, locales: ["en", "de", "fr"] });
    const terms = (await store.listContentEntries(site.id))[0]?.terms;
    const originals: ContentEntry[] = [];
    for (let i = 0; i < 3; i++) {
      const en = await store.createContentEntry({
        siteId: site.id,
        collection: "posts",
        slug: `p${i}`,
        locale: "en",
        status: "published",
        title: `P${i}`,
        body: { format: "markdown", value: `# P${i}` },
        fields: {},
        tags: [],
        ...(terms ? { terms } : {}),
        author: actor,
      });
      originals.push(en);
      for (const locale of ["de", "fr"])
        await store.createContentEntry({
          siteId: site.id,
          collection: "posts",
          slug: `p${i}-${locale}`,
          locale,
          status: "published",
          title: `P${i} ${locale}`,
          body: { format: "markdown", value: `# P${i} ${locale}` },
          fields: {},
          tags: [],
          ...(terms ? { terms } : {}),
          author: actor,
          translation: {
            group: en.id,
            method: "human",
            source: { id: en.id, locale: "en", rev: en.rev, hash: await nodeHash(en) },
          },
        });
    }
    const ctx = { sql, blobs };
    const publish = () => store.createSnapshot(site.id, { actor, reason: "publish" });
    const first = await publish();
    await writeScopedIndex(ctx, first);
    const open = async (snapshotId: string) => {
      const leaves = (await snapshotLeaves(sql, snapshotId)) as Parameters<typeof packGroups>[0];
      const layout = await readLayout(blobs, site.id);
      if (!layout) throw new Error("no pointer");
      return ScopedIndex.open(ctx, { id: snapshotId, siteId: site.id }, { leaves, layout });
    };
    return { sql, blobs, store, site, ctx, publish, first, originals, open };
  }

  it("cuts the index per locale and reads one locale's records", async () => {
    const { blobs, site, first, open, originals } = await scoped();
    const layout = await readLayout(blobs, site.id);
    expect(Object.keys(layout?.index?.locales ?? {}).sort()).toEqual(["de", "en", "fr"]);
    expect(layout?.index?.routes).toBeDefined();
    const index = await open(first.id);
    expect(index.rebuilt).toBe(false);
    expect(index.locales().sort()).toEqual(["de", "en", "fr"]);
    expect(index.base.refs.some((r) => r.kind === "contentEntry")).toBe(false);
    expect(index.base.refs.some((r) => r.kind === "site")).toBe(true);
    const de = await index.locale("de");
    expect(de.refs).toHaveLength(3);
    for (const ref of de.refs) {
      const record = de.bodies.get(ref.hash) as { entry: ContentEntry };
      expect(isEntryRecord(record)).toBe(true);
      expect(record.entry.locale).toBe("de");
    }
    const group = (originals[0] as ContentEntry).id;
    const members = await index.members(group);
    expect(members.map((m) => m.locale).sort()).toEqual(["de", "en", "fr"]);
    expect((await index.route(group))?.locale).toBe("en");
  });

  it("an edit in de keeps en's and fr's packs and leaves routes alone", async () => {
    const { blobs, store, site, ctx, publish, first, open } = await scoped();
    const before = (await open(first.id)).root;
    const post = (await store.listContentEntries(site.id, "posts")).find(
      (e) => e.locale === "de",
    ) as ContentEntry;
    await store.updateContentEntry({ ...post, title: "Neu" });
    const second = await publish();
    blobs.puts = [];
    await writeScopedIndex(ctx, second, { since: first.id });
    const after = (await open(second.id)).root;
    expect(after.locales.get("en")?.packs).toEqual(before.locales.get("en")?.packs);
    expect(after.locales.get("fr")?.packs).toEqual(before.locales.get("fr")?.packs);
    expect(after.locales.get("de")?.packs).not.toEqual(before.locales.get("de")?.packs);
    expect(after.routes.packs).toEqual(before.routes.packs);
    // the de group, the root and the base groups the edit changed
    const written = indexPuts(blobs);
    expect(written).toContain(indexKey(site.id, after.id));
    const de = [...(after.locales.get("de")?.packs.values() ?? [])];
    expect(written.filter((k) => de.some((id) => k.endsWith(`${id}.json`)))).toHaveLength(1);
  });

  it("names every pack a scoped snapshot keeps in its root (packsNamedBy)", async () => {
    const { blobs, site, first, open } = await scoped();
    const root = (await open(first.id)).root;
    const bytes = await blobs.get(indexKey(site.id, root.id));
    if (!bytes) throw new Error("no root");
    const named = packsNamedBy(bytes) ?? [];
    const ids = [
      ...root.base.packs.values(),
      ...root.routes.packs.values(),
      ...(root.links?.packs.values() ?? []),
      ...[...root.locales.values()].flatMap((l) => [...l.packs.values()]),
    ];
    expect(named).toEqual([...new Set(ids.map((id) => indexKey(site.id, id)))].sort());
    expect(root.links).toBeDefined();
    for (const key of named) expect(await blobs.get(key)).not.toBeNull();
    expect(named).not.toContain(indexKey(site.id, root.id));
    expect(packsNamedBy(new TextEncoder().encode("{}"))).toBeUndefined();
  });

  it("links default-locale paths to their versions, reading one links group", async () => {
    const { blobs, first, open, originals } = await scoped();
    const index = await open(first.id);
    const en = originals[0] as ContentEntry;
    blobs.gets = [];
    const found = await index.links([`/posts/${en.slug}/`, "/posts/none"]);
    const target = found?.get(`/posts/${en.slug}`);
    expect(target?.id).toBe(en.id);
    expect(target?.versions.map((v) => [v.locale, v.path])).toEqual([
      ["de", `/posts/${en.slug}-de`],
      ["fr", `/posts/${en.slug}-fr`],
    ]);
    expect(found?.has("/posts/none")).toBe(false);
    expect(blobs.gets.filter((k) => k.startsWith("index/")).length).toBeLessThanOrEqual(2);
  });

  it("rebuilds a missing scope pack from the render packs and writes it back", async () => {
    const { blobs, site, first, open, store } = await scoped();
    await store.writeSnapshotPacks(first);
    const root = (await open(first.id)).root;
    const [id] = [...(root.locales.get("fr")?.packs.values() ?? [])];
    if (!id) throw new Error("no fr pack");
    await blobs.delete(indexKey(site.id, id));
    packCache.clear();
    const index = await open(first.id);
    expect((await index.locale("fr")).refs).toHaveLength(3);
    expect(index.rebuilt).toBe(true);
    blobs.puts = [];
    await index.persist();
    expect(indexPuts(blobs)).toContain(indexKey(site.id, id));
    expect(await blobs.get(indexKey(site.id, id))).not.toBeNull();
  });
});

const indexPuts = (blobs: CountingBlobs) => blobs.puts.filter((k) => k.startsWith("index/"));
