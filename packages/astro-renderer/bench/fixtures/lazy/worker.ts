/**
 * Bench-only Worker for RFC-0059 2b's merge gate (#675): a site of N nodes (over one or more
 * locales) on D1 and R2, served the way the Site Worker serves it (`SiteResolver`, then a
 * `SnapshotSource` view per request), with every blob read, D1 call and Cache API call counted.
 *
 * - `POST /seed?n=&locales=` migrates, seeds a starter site, adds published posts up to `n` nodes
 *   (spread over `locales` locales) and publishes: render packs, and index packs past 6 MB.
 * - `POST /reset` forgets the isolate's resolvers and empties its pack cache: the next request is
 *   cold (the code stays warm, as in a reused isolate after eviction).
 * - `GET /req?site=&kind=health|search|media|page|entry|rss|features[&slug=]` serves one request:
 *   health resolves only; `search` reads the site node as `search.json` does; `media` looks an
 *   asset up by prefix; `page` draws a list page (the home page, the newest posts as cards with
 *   reading time, the main menu); `entry` an entry page (`slug`, default the newest post); `rss` the
 *   locale feed; `features` touches no store, as the entry answers it before any. Counts are taken
 *   when the answer is ready; read-through writes run after it, uncounted.
 * - `POST /edit?site=` retitles the newest default-locale post and publishes; answers its slug and
 *   the bytes the publish wrote under `packs/` and `index/`.
 *
 * #762 adds: `seed` with `translated=1` (each en post has its de and fr translations, one
 * translation group each) and `expiry=1` (posts get a non-localized `day` and an expiry rule, so
 * translations read their originals' dates); `req` with `locale=` (a page or entry page in that
 * locale, as `loadView` draws it: its list or entry, the menu, its link localizer and, for an
 * entry, its hreflang alternates), `kind=sitemap`; and each request's index reads by scope
 * (`scopes`: base, root, routes and each locale, read from the snapshot's index root).
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  type EdgeBodyCache,
  entryPath,
  indexKey,
  indexRootId,
  LAZY_BODY_BYTES,
  nodeHash,
  packCache,
  parseRoot,
  readLayout,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
} from "@cloudhal/core-ts";
import { GATES_ENFORCED } from "@cloudhal/core-ts/availability";
import { type BlobStore, migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { edgeBodyCache } from "../../../src/edge-bodies.ts";
import { entryReadingMinutes } from "../../../src/kit.ts";
import { localeFeedXml, localizedSitemap } from "../../../src/locale-feeds.ts";
import {
  alternatesFor,
  type LinkLocalize,
  linkLocalizer,
  localizeLinksAsync,
} from "../../../src/locales.ts";
import type { NavItem } from "../../../src/navigation.ts";
import { SiteResolver } from "../../../src/resolver.ts";
import { siteOnly } from "../../../src/site-only.ts";

interface Env {
  DB: D1Database;
  BLOBS: R2Bucket;
}

interface Counts {
  gets: number;
  getBytes: number;
  byPrefix: Record<string, number>;
  /** Sequential phases of blob reads: a read that starts with none in flight. */
  phases: number;
  inFlight: number;
  puts: number;
  putBytes: number;
  packBytes: number;
  indexBytes: number;
  sql: number;
  edge: number;
  /** The `index/` pack ids read, in order (classified by scope after the request). */
  index: string[];
}

const zero = (): Counts => ({
  gets: 0,
  getBytes: 0,
  byPrefix: {},
  phases: 0,
  inFlight: 0,
  puts: 0,
  putBytes: 0,
  packBytes: 0,
  indexBytes: 0,
  sql: 0,
  edge: 0,
  index: [],
});

/** The counts requests add to; swapped per request (one request at a time in the bench). */
let counts = zero();

const prefixOf = (key: string) =>
  key.endsWith("groups.json") ? "pointer" : (key.split("/")[0] ?? "other");

function countingBlobs(inner: BlobStore): BlobStore {
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === "get")
        return async (key: string) => {
          const c = counts;
          c.gets++;
          c.byPrefix[prefixOf(key)] = (c.byPrefix[prefixOf(key)] ?? 0) + 1;
          if (key.startsWith("index/") && !key.endsWith("groups.json"))
            c.index.push(key.slice(key.lastIndexOf("/") + 1, -".json".length));
          if (c.inFlight++ === 0) c.phases++;
          try {
            const bytes = await target.get(key);
            c.getBytes += bytes?.byteLength ?? 0;
            return bytes;
          } finally {
            c.inFlight--;
          }
        };
      if (prop === "put")
        return async (key: string, data: Uint8Array, options?: never) => {
          const c = counts;
          c.puts++;
          c.putBytes += data.byteLength;
          if (key.startsWith("packs/")) c.packBytes += data.byteLength;
          if (key.startsWith("index/")) c.indexBytes += data.byteLength;
          return target.put(key, data, options);
        };
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function countingSql(inner: SqlDriver): SqlDriver {
  return new Proxy(inner, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      if (prop === "get" || prop === "all" || prop === "run" || prop === "batch")
        return (...args: unknown[]) => {
          counts.sql++;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      return value.bind(target);
    },
  });
}

function countingEdge(inner: EdgeBodyCache): EdgeBodyCache {
  return {
    get: (hash) => {
      counts.edge++;
      return inner.get(hash);
    },
    put: (hash, bytes) => {
      counts.edge++;
      inner.put(hash, bytes);
    },
  };
}

const storeOf = (env: Env) =>
  new SiteGraphStore({
    sql: countingSql(new D1Driver(env.DB)),
    blobs: countingBlobs(new R2BlobStore(env.BLOBS)),
    // the bench's renderer is this Worker: it enforces derived gates (#762's expiry seed)
    gates: GATES_ENFORCED,
  });

const actor = { kind: "human" as const, id: "user_lazybench1" };
const resolvers = new Map<string, SiteResolver>();
let pending: Promise<unknown>[] = [];

function resolverOf(env: Env, siteId: string): SiteResolver {
  let r = resolvers.get(siteId);
  if (!r) {
    r = new SiteResolver({
      store: storeOf(env),
      siteId,
      pointerTtlMs: 0,
      previewCookie: false,
      persistBundle: (task) => pending.push(task),
      edgeBodies: countingEdge(edgeBodyCache(caches.default, (task) => pending.push(task))),
    });
    resolvers.set(siteId, r);
  }
  return r;
}

async function publish(env: Env, siteId: string) {
  counts = zero();
  const store = storeOf(env);
  const snap = await store.createSnapshot(siteId, { actor, reason: "publish" });
  await store.publish((await store.getSite(siteId)) as Site, snap.id);
  const c = counts;
  return {
    snapshotId: snap.id,
    nodes: snap.nodes.length,
    packBytes: c.packBytes,
    indexBytes: c.indexBytes,
  };
}

/** #762's translated seed: the `day` field and its expiry rule on posts. */
async function withExpiry(store: SiteGraphStore, site: Site): Promise<Site> {
  const posts = {
    ...site.collections?.posts,
    fields: [{ key: "day", type: "date", labels: { en: { label: "Day" } }, localized: false }],
    expiry: { field: "day", action: "unlist" },
  };
  return store.updateSite({ ...site, collections: { ...site.collections, posts } } as never);
}

interface SeedOptions {
  locales: [string, ...string[]];
  translated: boolean;
  expiry: boolean;
}

async function seedPosts(store: SiteGraphStore, site: Site, n: number, o: SeedOptions) {
  let nodes = (await store.currentNodeRefs(site.id)).length;
  const terms = (await store.listContentEntries(site.id))[0]?.terms;
  let original: ContentEntry | undefined;
  for (let i = 0; nodes < n; i++, nodes++) {
    const locale = o.locales[i % o.locales.length] as string;
    const translation =
      o.translated && original && locale !== o.locales[0]
        ? {
            group: original.id,
            method: "human" as const,
            source: {
              id: original.id,
              locale: original.locale,
              rev: original.rev,
              hash: await nodeHash(original),
            },
          }
        : undefined;
    const day = `${2030 + (i % 50)}-0${1 + (i % 9)}-1${i % 10}`;
    const entry = await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `post-${i}`,
      locale,
      status: "published",
      title: `Post ${i}`,
      body: { format: "markdown", value: `# Post ${i}\n\n${"Some words of a post. ".repeat(60)}` },
      fields: o.expiry && !translation ? { day } : {},
      tags: [],
      ...(terms ? { terms } : {}),
      ...(translation ? { translation } : {}),
      author: actor,
    });
    if (locale === o.locales[0]) original = entry;
  }
}

async function seed(env: Env, url: URL): Promise<Response> {
  const n = Number(url.searchParams.get("n") ?? "161");
  const locales = ["en", "de", "fr"].slice(0, Number(url.searchParams.get("locales") ?? "1")) as [
    string,
    ...string[],
  ];
  const store = storeOf(env);
  await migrate(store.sql, migrations);
  let site = await seedStarterSite(store, { name: "Bench", slug: `bench-${Date.now()}` });
  if (locales.length > 1) site = await store.updateSite({ ...site, locales });
  const expiry = url.searchParams.get("expiry") === "1";
  if (expiry) site = await withExpiry(store, site);
  await seedPosts(store, site, n, {
    locales,
    translated: url.searchParams.get("translated") === "1",
    expiry,
  });
  const published = await publish(env, site.id);
  const plain = new R2BlobStore(env.BLOBS);
  const leaves = await snapshotLeaves(store.sql, published.snapshotId);
  const bytes = Array.isArray(leaves) ? leaves.reduce((s, l) => s + l.bytes, 0) : 0;
  const layout = await readLayout(plain, site.id);
  return Response.json({
    siteId: site.id,
    ...published,
    bytes,
    lazy: bytes > LAZY_BODY_BYTES,
    g: layout?.g,
    gi: layout?.index?.g,
    scopes: layout?.index?.locales
      ? {
          base: layout.index.base?.g,
          routes: layout.index.routes?.g,
          links: layout.index.links?.g,
          locales: Object.fromEntries(
            Object.entries(layout.index.locales).map(([l, c]) => [l, c.g]),
          ),
        }
      : undefined,
  });
}

type Kind = "health" | "search" | "media" | "page" | "entry" | "rss" | "features" | "sitemap";

const BENCH_ORIGIN = "https://bench.example.test";

interface Ask {
  kind: Kind;
  siteId: string;
  slug: string | undefined;
  /** The page's locale (default: the site's). */
  locale: string | undefined;
}

async function serve(env: Env, ask: Ask) {
  const { kind, siteId, slug } = ask;
  if (kind === "features") return { features: 1 };
  const r = resolverOf(env, siteId);
  const res = await r.resolve(new Request("https://bench.example.test/"));
  if (res.kind !== "published") throw new Error(res.kind);
  const source = res.source;
  if (kind === "health") return { state: "serve" };
  if (kind === "search") return { locale: (await siteOnly(source)).defaultLocale };
  // a prefix no asset has: the lookup still needs the snapshot's assets, as the media route does
  if (kind === "media") return { found: (await source.assetByPrefix("0123456789abcdef"))?.id };
  const site = await source.site();
  const locale = ask.locale ?? site.defaultLocale;
  if (kind === "sitemap")
    return {
      urls: (await localizedSitemap(source, BENCH_ORIGIN, "bench.example.test")).length,
    };
  if (kind === "rss")
    return {
      bytes: (
        await localeFeedXml(source, {
          origin: "https://bench.example.test",
          locale: site.defaultLocale,
        })
      ).length,
    };
  // what `loadView` asks of every page in a locale: the link localizer and the menu
  const links = await linkLocalizer(source, locale, BENCH_ORIGIN);
  const menu = await source.navigation("main", locale);
  if (kind === "entry") {
    const newest = slug ?? (await source.entries("posts", locale))[0]?.slug ?? "";
    const entry = await source.entryBySlug("posts", newest, locale);
    const alternates = entry ? await alternatesFor(source, entry, BENCH_ORIGIN) : [];
    // the body's links and the menu, as the locale middleware rewrites them (#762 C)
    await localize(links, [
      ...hrefsOf(menu?.items ?? []),
      ...linkedPaths(site, entry ? [entry] : []),
    ]);
    return {
      entry: entry?.slug,
      body: entry?.body.value.length ?? 0,
      alternates: alternates.length,
      links: links !== undefined,
    };
  }
  const home = await source.pageByPath("/");
  const cards = (await source.entries("posts", locale)).slice(0, 10);
  const minutes = cards.map((e: ContentEntry) => entryReadingMinutes(e));
  await localize(links, [...hrefsOf(menu?.items ?? []), ...linkedPaths(site, cards)]);
  return {
    home: home?.id,
    cards: cards.length,
    minutes: minutes.reduce((a, b) => a + b, 0),
    lazy: await source.lazy(),
    links: links !== undefined,
  };
}

/** The hrefs of a menu's items, groups' children too. */
function hrefsOf(items: readonly NavItem[]): string[] {
  return items.flatMap((i) => [...(i.href ? [i.href] : []), ...hrefsOf(i.children)]);
}

/**
 * What a page's HTML links to besides its menu: each shown entry's path without a locale prefix
 * (a post that links to its siblings as an editor wrote them, in the default locale's form).
 */
const linkedPaths = (site: Site, entries: readonly ContentEntry[]) =>
  entries.map((e) => entryPath(site, e));

/** The page's links rewritten by the localizer, as the locale middleware does. */
async function localize(links: LinkLocalize | undefined, hrefs: readonly string[]) {
  if (!links) return 0;
  const html = hrefs.map((h) => `<a href="${h}">x</a>`).join("");
  return (await localizeLinksAsync(html, links)).length;
}

/** The index packs read, by scope: the snapshot's root names its scopes' packs. */
async function scopesOf(env: Env, siteId: string, ids: readonly string[]) {
  if (ids.length === 0) return {};
  const store = storeOf(env);
  const plain = new R2BlobStore(env.BLOBS);
  const snapshotId = (await store.getSite(siteId))?.publishedSnapshotId;
  const leaves = snapshotId ? await snapshotLeaves(store.sql, snapshotId) : undefined;
  if (!Array.isArray(leaves)) return {};
  const rootId = await indexRootId(leaves);
  const bytes = await plain.get(indexKey(siteId, rootId));
  const root = bytes ? parseRoot(bytes, rootId) : undefined;
  if (!root) return { v1: ids.length };
  const scope = new Map<string, string>([[rootId, "root"]]);
  for (const id of root.routes.packs.values()) scope.set(id, "routes");
  for (const id of root.links?.packs.values() ?? []) scope.set(id, "links");
  for (const [l, ref] of root.locales) for (const id of ref.packs.values()) scope.set(id, l);
  const out: Record<string, number> = {
    routesGroups: root.routes.packs.size,
    linksGroups: root.links?.packs.size ?? 0,
  };
  for (const id of ids) {
    const k = scope.get(id) ?? "base";
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

async function req(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const kind = (url.searchParams.get("kind") ?? "page") as Kind;
  counts = zero();
  pending = [];
  const t0 = performance.now();
  const out = await serve(env, {
    kind,
    siteId,
    slug: url.searchParams.get("slug") ?? undefined,
    locale: url.searchParams.get("locale") ?? undefined,
  });
  const ms = performance.now() - t0;
  const c = counts;
  counts = zero();
  await Promise.allSettled(pending);
  const { inFlight: _, index, ...reads } = c;
  const scopes = await scopesOf(env, siteId, index);
  counts = zero();
  return Response.json({ kind, ms, out, ...reads, scopes, cache: packCache.bytes });
}

async function reset(): Promise<Response> {
  resolvers.clear();
  packCache.clear();
  return Response.json({ ok: true });
}

async function edit(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const store = storeOf(env);
  const site = (await store.getSite(siteId)) as Site;
  // #762: the newest post of the default locale (the page the gate draws again)
  const post = (await store.listContentEntries(siteId, "posts"))
    .filter((e) => e.locale === site.defaultLocale)
    .sort((a, b) =>
      (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt),
    )[0] as ContentEntry;
  await store.updateContentEntry({ ...post, title: `${post.title} (edited)` });
  return Response.json({ slug: post.slug, ...(await publish(env, siteId)) });
}

const routes: Record<string, (env: Env, url: URL) => Promise<Response>> = {
  "/seed": seed,
  "/reset": reset,
  "/req": req,
  "/edit": edit,
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const route = routes[url.pathname];
    if (!route) return new Response("not found", { status: 404 });
    try {
      return await route(env, url);
    } catch (e) {
      return new Response(e instanceof Error ? (e.stack ?? e.message) : String(e), { status: 500 });
    }
  },
};
