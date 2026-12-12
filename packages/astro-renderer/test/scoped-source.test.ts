/**
 * #762 in the renderer, forced lazy (`lazyBodyBytes: 0`) over an index cut in scopes: a de page
 * reads the base, the root and de's records only; hreflang alternates come from one `routes`
 * group; an entry by id in another locale reads that locale; the sitemap reads every locale; and
 * every locale's view sits in the one pack cache within its cap.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  type IndexRoot,
  nodeHash,
  PACK_CACHE_BYTES,
  packCache,
  readLayout,
  ScopedIndex,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
  viewCacheKey,
  writeScopedIndex,
} from "@cloudhal/core-ts";
import { GATES_ENFORCED } from "@cloudhal/core-ts/availability";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { localizedSitemap } from "../src/locale-feeds.ts";
import { alternatesFor, linkLocalizer, localizeLinksAsync } from "../src/locales.ts";
import { SiteResolver } from "../src/resolver.ts";
import type { SnapshotSource } from "../src/source.ts";

const actor = { kind: "human" as const, id: "user_scopedsrc01" };
const LOCALES: [string, ...string[]] = ["en", "de", "fr"];

class CountingBlobs extends MemoryBlobStore {
  gets: string[] = [];
  override async get(key: string) {
    this.gets.push(key);
    return super.get(key);
  }
}

/** `expiry`: posts hide a day after a non-localized `day`, and the first original's has passed. */
async function setup(options: { expiry?: boolean } = {}) {
  const blobs = new CountingBlobs();
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs, gates: GATES_ENFORCED });
  await store.init();
  const seeded = await seedStarterSite(store, { name: "Scoped", slug: "scoped" });
  let site = await store.updateSite({ ...seeded, locales: LOCALES });
  if (options.expiry) {
    const posts = {
      ...site.collections?.posts,
      fields: [{ key: "day", type: "date", labels: { en: { label: "Day" } }, localized: false }],
      expiry: { field: "day", action: "hide" },
    };
    site = await store.updateSite({
      ...site,
      collections: { ...site.collections, posts },
    } as never);
  }
  let originals = (await store.listContentEntries(site.id, "posts")).filter(
    (e) => e.status === "published",
  );
  if (options.expiry)
    originals = await Promise.all(
      originals.map((e, i) =>
        store.updateContentEntry({
          ...e,
          fields: { ...e.fields, day: i === 0 ? "2020-01-01" : "2999-01-01" },
        }),
      ),
    );
  for (const en of originals)
    for (const locale of ["de", "fr"])
      await store.createContentEntry({
        siteId: site.id,
        collection: en.collection,
        status: "published",
        body: en.body,
        fields: en.fields,
        tags: en.tags,
        ...(en.terms ? { terms: en.terms } : {}),
        slug: `${en.slug}-${locale}`,
        locale,
        title: `${en.title} (${locale})`,
        author: actor,
        translation: {
          group: en.id,
          method: "human",
          source: { id: en.id, locale: "en", rev: en.rev, hash: await nodeHash(en) },
        },
      } as never);
  const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
  await store.publish((await store.getSite(site.id)) as Site, snap.id);
  const ctx = { sql, blobs };
  await writeScopedIndex(ctx, snap);
  const layout = await readLayout(blobs, site.id);
  if (!layout?.index?.locales) throw new Error("no scope cuts");
  const leaves = (await snapshotLeaves(sql, snap.id)) as never;
  const { root } = await ScopedIndex.open(ctx, snap, { leaves, layout });
  packCache.clear();
  const resolver = new SiteResolver({ store, siteId: site.id, pointerTtlMs: 0, lazyBodyBytes: 0 });
  /** Changes the first post `pick` finds, publishes and writes the scopes; the new root. */
  const edit = async (
    pick: (e: ContentEntry) => boolean,
    change: (e: ContentEntry) => ContentEntry,
  ) => {
    const post = (await store.listContentEntries(site.id, "posts")).find(pick) as ContentEntry;
    await store.updateContentEntry(change(post));
    const next = await store.createSnapshot(site.id, { actor, reason: "publish" });
    await store.publish((await store.getSite(site.id)) as Site, next.id);
    await writeScopedIndex(ctx, next, { since: snap.id });
    const leaves = (await snapshotLeaves(sql, next.id)) as never;
    const layout = await readLayout(blobs, site.id);
    if (!layout) throw new Error("no pointer");
    return (await ScopedIndex.open(ctx, next, { leaves, layout })).root;
  };
  /** Retitles a de post. */
  const editDe = () =>
    edit(
      (e) => e.locale === "de",
      (e) => ({ ...e, title: "Neu" }),
    );
  return { blobs, store, site, snap, root, resolver, originals, edit, editDe };
}

/** The scope each `index/` read belongs to (`base` for anything the root does not name). */
function scopesRead(blobs: CountingBlobs, root: IndexRoot): string[] {
  const scope = new Map<string, string>([[root.id, "root"]]);
  for (const id of root.base.packs.values()) scope.set(id, "base");
  for (const id of root.routes.packs.values()) scope.set(id, "routes");
  for (const id of root.links?.packs.values() ?? []) scope.set(id, "links");
  for (const [locale, ref] of root.locales)
    for (const id of ref.packs.values()) scope.set(id, locale);
  const out = new Set<string>();
  for (const key of blobs.gets) {
    if (!key.startsWith("index/") || key.endsWith("groups.json")) continue;
    const id = key.slice(key.lastIndexOf("/") + 1, -".json".length);
    out.add(scope.get(id) ?? "unnamed");
  }
  return [...out].sort();
}

async function published(resolver: SiteResolver, host = "https://scoped.example/") {
  const r = await resolver.resolve(new Request(host));
  if (r.kind !== "published") throw new Error(r.kind);
  return r.source as SnapshotSource;
}

describe("scoped snapshot source (#762)", () => {
  beforeEach(() => packCache.clear());

  it("a de list reads the base, the root and de's records only", async () => {
    const { blobs, resolver, root } = await setup();
    blobs.gets = [];
    const source = await published(resolver);
    const de = await source.entries("posts", "de");
    expect(de.length).toBeGreaterThan(0);
    expect(de.every((e) => e.locale === "de")).toBe(true);
    expect(scopesRead(blobs, root)).toEqual(["base", "de", "root"]);
    // the pointer only: no render pack, no body
    expect(blobs.gets.filter((k) => !k.startsWith("index/") && !k.endsWith("groups.json"))).toEqual(
      [],
    );
  });

  it("a de page's links come from the links groups of its paths, never from en's records", async () => {
    const { blobs, resolver, root, snap, originals } = await setup();
    const source = await published(resolver);
    await source.entries("posts", "de");
    const en = originals[0] as ContentEntry;
    blobs.gets = [];
    const links = await linkLocalizer(source, "de", "https://scoped.example");
    if (!links?.prepare) throw new Error("no scoped localizer");
    expect(blobs.gets.filter((k) => !k.endsWith("groups.json"))).toEqual([]);
    const html = `<a href="/posts/${en.slug}">x</a><a href="/search">s</a>`;
    expect(await localizeLinksAsync(html, links)).toContain(`href="/de/posts/${en.slug}-de"`);
    expect(scopesRead(blobs, root)).toEqual(["links"]);
    expect(blobs.gets.filter((k) => k.startsWith("index/"))).toHaveLength(1);
    expect(packCache.getValue(viewCacheKey(snap.id, "en"))).toBeUndefined();
    // the next de page parses nothing again
    blobs.gets = [];
    const again = await linkLocalizer(source, "de", "https://scoped.example");
    await again?.prepare?.([`/posts/${en.slug}`]);
    expect(again?.(`/posts/${en.slug}`)).toBe(`/de/posts/${en.slug}-de`);
    expect(scopesRead(blobs, root)).toEqual([]);
  });

  it("a translation's derived gate comes with its record, never from the original's locale", async () => {
    const { blobs, resolver, root, originals } = await setup({ expiry: true });
    const expired = originals[0] as ContentEntry;
    blobs.gets = [];
    const source = await published(resolver);
    const de = await source.entries("posts", "de");
    expect(de.length).toBe(originals.length - 1);
    expect(de.some((e) => e.translation?.group === expired.id)).toBe(false);
    expect(scopesRead(blobs, root)).toEqual(["base", "de", "root"]);
  });

  it("an original's new date rewrites its translations' packs and one routes group", async () => {
    const { resolver, root, originals, edit } = await setup({ expiry: true });
    const expired = originals[0] as ContentEntry;
    const next = await edit(
      (e) => e.id === expired.id,
      (e) => ({ ...e, fields: { ...e.fields, day: "2999-01-01" } }),
    );
    const changed = (scope: { packs: ReadonlyMap<number, string> } | undefined, was = scope) =>
      [...(scope?.packs.values() ?? [])].filter(
        (id) => ![...(was?.packs.values() ?? [])].includes(id),
      );
    for (const l of ["de", "fr"])
      expect(changed(next.locales.get(l), root.locales.get(l))).toHaveLength(1);
    expect(changed(next.routes, root.routes).length).toBeLessThanOrEqual(1);
    const de = await (await published(resolver)).entries("posts", "de");
    expect(de.some((e) => e.translation?.group === expired.id)).toBe(true);
  });

  it("alternates come from one routes group, without reading en or fr", async () => {
    const { blobs, resolver, root } = await setup();
    const source = await published(resolver);
    const [entry] = await source.entries("posts", "de");
    if (!entry) throw new Error("no de post");
    blobs.gets = [];
    const alternates = await alternatesFor(source, entry, "https://scoped.example");
    expect(alternates.map((a) => a.locale).sort()).toEqual(["de", "en", "fr", "x-default"]);
    expect(alternates.find((a) => a.locale === "fr")?.href).toContain(
      `${entry.slug.slice(0, -3)}-fr`,
    );
    expect(scopesRead(blobs, root)).toEqual(["routes"]);
    const routeReads = blobs.gets.filter((k) =>
      [...root.routes.packs.values()].some((id) => k.endsWith(`/${id}.json`)),
    );
    expect(routeReads).toHaveLength(1);
  });

  it("an entry by id in another locale reads its row, then that locale", async () => {
    const { blobs, resolver, root, originals } = await setup();
    const source = await published(resolver);
    await source.entries("posts", "de");
    const en = originals[0] as ContentEntry;
    blobs.gets = [];
    expect((await source.entryById(en.id))?.id).toBe(en.id);
    expect(scopesRead(blobs, root)).toEqual(["en", "routes"]);
    // one routes group and one en pack, no en view
    expect(blobs.gets.filter((k) => k.startsWith("index/"))).toHaveLength(2);
  });

  it("a scope pack missing after the load is rebuilt and written back by the next request", async () => {
    const { blobs, resolver, root, site } = await setup();
    const [fr] = [...(root.locales.get("fr")?.packs.values() ?? [])];
    if (!fr) throw new Error("no fr pack");
    await blobs.delete(`index/${site.id}/${fr}.json`);
    const source = await published(resolver);
    await source.entries("posts", "de");
    expect((await source.entries("posts", "fr")).length).toBeGreaterThan(0);
    const tasks: Promise<unknown>[] = [];
    source.persistBundle((t) => tasks.push(t));
    await Promise.all(tasks);
    expect(await blobs.get(`index/${site.id}/${fr}.json`)).not.toBeNull();
  });

  it("after a de edit, the next snapshot's views read only the pack it changed", async () => {
    const { blobs, resolver, root, editDe } = await setup();
    const before = await published(resolver);
    await before.entries("posts", "de");
    await before.entries("posts", "en");
    await linkLocalizer(before, "de", "https://scoped.example");
    const next = await editDe();
    const changed = [...(next.locales.get("de")?.packs.values() ?? [])].filter(
      (id) => ![...(root.locales.get("de")?.packs.values() ?? [])].includes(id),
    );
    expect(changed).toHaveLength(1);
    blobs.gets = [];
    const after = await published(resolver);
    expect(after.snapshot.id).not.toBe(before.snapshot.id);
    expect((await after.entries("posts", "de")).some((e) => e.title === "Neu")).toBe(true);
    await after.entries("posts", "en");
    await linkLocalizer(after, "de", "https://scoped.example");
    const locales = blobs.gets.filter((k) =>
      [...next.locales.values()].some((ref) =>
        [...ref.packs.values()].some((id) => k.endsWith(`/${id}.json`)),
      ),
    );
    expect(locales).toHaveLength(1);
    expect(locales[0]?.endsWith(`/${changed[0]}.json`)).toBe(true);
  });

  it("the sitemap reads every locale, and every view fits the one cache", async () => {
    const { resolver, snap } = await setup();
    const source = await published(resolver);
    const urls = await localizedSitemap(source, "https://scoped.example", "scoped.example");
    expect(urls.length).toBeGreaterThan(0);
    for (const locale of LOCALES)
      expect(packCache.getValue(viewCacheKey(snap.id, locale))).toBeDefined();
    expect(packCache.bytes).toBeLessThanOrEqual(PACK_CACHE_BYTES);
  });
});
