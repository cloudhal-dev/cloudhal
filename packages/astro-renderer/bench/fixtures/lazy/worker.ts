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
 * - `POST /edit?site=` retitles the newest post and publishes; answers its slug and the bytes the
 *   publish wrote under `packs/` and `index/`.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  type EdgeBodyCache,
  LAZY_BODY_BYTES,
  packCache,
  readLayout,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
} from "@cloudhal/core-ts";
import { type BlobStore, migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { edgeBodyCache } from "../../../src/edge-bodies.ts";
import { entryReadingMinutes } from "../../../src/kit.ts";
import { localeFeedXml } from "../../../src/locale-feeds.ts";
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

async function seed(env: Env, url: URL): Promise<Response> {
  const n = Number(url.searchParams.get("n") ?? "161");
  const locales = ["en", "de", "fr"].slice(0, Number(url.searchParams.get("locales") ?? "1")) as [
    string,
    ...string[],
  ];
  const store = storeOf(env);
  await migrate(store.sql, migrations);
  const site = await seedStarterSite(store, { name: "Bench", slug: `bench-${Date.now()}` });
  if (locales.length > 1) await store.updateSite({ ...site, locales });
  let nodes = (await store.currentNodeRefs(site.id)).length;
  const terms = (await store.listContentEntries(site.id))[0]?.terms;
  for (let i = 0; nodes < n; i++, nodes++)
    await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `post-${i}`,
      locale: locales[i % locales.length] as string,
      status: "published",
      title: `Post ${i}`,
      body: { format: "markdown", value: `# Post ${i}\n\n${"Some words of a post. ".repeat(60)}` },
      fields: {},
      tags: [],
      ...(terms ? { terms } : {}),
      author: actor,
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
  });
}

type Kind = "health" | "search" | "media" | "page" | "entry" | "rss" | "features";

async function serve(env: Env, kind: Kind, siteId: string, slug: string | undefined) {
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
  if (kind === "rss")
    return {
      bytes: (
        await localeFeedXml(source, {
          origin: "https://bench.example.test",
          locale: site.defaultLocale,
        })
      ).length,
    };
  if (kind === "entry") {
    const newest = slug ?? (await source.entries("posts"))[0]?.slug ?? "";
    const entry = await source.entryBySlug("posts", newest);
    return { entry: entry?.slug, body: entry?.body.value.length ?? 0 };
  }
  const home = await source.pageByPath("/");
  const cards = (await source.entries("posts")).slice(0, 10);
  const minutes = cards.map((e: ContentEntry) => entryReadingMinutes(e));
  await source.navigation("main");
  return {
    home: home?.id,
    cards: cards.length,
    minutes: minutes.reduce((a, b) => a + b, 0),
    lazy: await source.lazy(),
  };
}

async function req(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const kind = (url.searchParams.get("kind") ?? "page") as Kind;
  counts = zero();
  pending = [];
  const t0 = performance.now();
  const out = await serve(env, kind, siteId, url.searchParams.get("slug") ?? undefined);
  const ms = performance.now() - t0;
  const c = counts;
  counts = zero();
  await Promise.allSettled(pending);
  const { inFlight: _, ...reads } = c;
  return Response.json({ kind, ms, out, ...reads, cache: packCache.bytes });
}

async function reset(): Promise<Response> {
  resolvers.clear();
  packCache.clear();
  return Response.json({ ok: true });
}

async function edit(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const store = storeOf(env);
  const post = (await store.listContentEntries(siteId, "posts")).sort((a, b) =>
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
