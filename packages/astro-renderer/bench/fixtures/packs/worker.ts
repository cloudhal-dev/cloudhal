/**
 * Bench-only Worker for RFC-0059 2a's merge gate (#674): a site of N nodes on D1 and R2, and the
 * first load of its published snapshot's bodies from old bundles or from render packs.
 *
 * - `POST /seed?n=` migrates, seeds a starter site, adds published posts up to `n` nodes,
 *   publishes, and writes the old bundle beside the packs (as 0.15 did at publish).
 * - `POST /edit?site=` loads the packs cold (filling the isolate's cache), retitles one post and
 *   publishes (packs written, and the old bundle the previous code would have written, by
 *   bytes), then loads again in the same request: bundles, and packs through the cache.
 * - `GET /load?site=&mode=packs|bundles[&cold=1]` loads the published snapshot's bodies through a
 *   fresh store: `packs` as the renderer does now (`readSnapshotPacks`, `fill`, through the
 *   isolate's pack cache, emptied first with `cold=1`), `bundles` as it did before
 *   (`readSnapshotBundle` of `bundles.ts`). Counts blob reads, bytes and D1 calls.
 * - `GET /render?site=` is a first render through `SnapshotSource` (packs), for context.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  packCache,
  readLayout,
  readSnapshotBundle as readOldBundle,
  SiteGraphStore,
  seedStarterSite,
  writeSnapshotBundle as writeOldBundle,
} from "@cloudhal/core-ts";
import { type BlobStore, migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { SnapshotSource } from "../../../src/source.ts";

interface Env {
  DB: D1Database;
  BLOBS: R2Bucket;
}

interface Counts {
  gets: number;
  getBytes: number;
  puts: number;
  putBytes: number;
  packPuts: number;
  packBytes: number;
  sql: number;
}

const zero = (): Counts => ({
  gets: 0,
  getBytes: 0,
  puts: 0,
  putBytes: 0,
  packPuts: 0,
  packBytes: 0,
  sql: 0,
});

function countingBlobs(inner: BlobStore, c: Counts): BlobStore {
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === "get")
        return async (key: string) => {
          c.gets++;
          const bytes = await target.get(key);
          c.getBytes += bytes?.byteLength ?? 0;
          return bytes;
        };
      if (prop === "put")
        return async (key: string, data: Uint8Array, options?: never) => {
          c.puts++;
          c.putBytes += data.byteLength;
          if (key.startsWith("packs/")) {
            c.packPuts++;
            c.packBytes += data.byteLength;
          }
          return target.put(key, data, options);
        };
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function countingSql(inner: SqlDriver, c: Counts): SqlDriver {
  return new Proxy(inner, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      if (prop === "get" || prop === "all" || prop === "run" || prop === "batch")
        return (...args: unknown[]) => {
          c.sql++;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      return value.bind(target);
    },
  });
}

function storeOf(env: Env, c: Counts) {
  const sql = countingSql(new D1Driver(env.DB), c);
  const blobs = countingBlobs(new R2BlobStore(env.BLOBS), c);
  return { sql, blobs, store: new SiteGraphStore({ sql, blobs }) };
}

const actor = { kind: "human" as const, id: "user_packsbench1" };
const decoder = new TextDecoder();

/** Publishes the working copy and, as before 2a, writes the snapshot's old bundle too. */
async function publish(env: Env, siteId: string) {
  const c = zero();
  const { blobs, store } = storeOf(env, c);
  const snap = await store.createSnapshot(siteId, { actor, reason: "publish" });
  await store.publish((await store.getSite(siteId)) as Site, snap.id);
  const packs = { puts: c.packPuts, bytes: c.packBytes };
  const before = c.putBytes;
  const puts = c.puts;
  await writeOldBundle(blobs, snap, async (ref) =>
    decoder.decode((await blobs.get(`nodes/${ref.hash}.json`)) as Uint8Array),
  );
  const bundles = { puts: c.puts - puts, bytes: c.putBytes - before };
  return { snapshotId: snap.id, nodes: snap.nodes.length, packs, bundles };
}

async function seed(env: Env, url: URL): Promise<Response> {
  const n = Number(url.searchParams.get("n") ?? "161");
  const c = zero();
  const { sql, store } = storeOf(env, c);
  await migrate(sql, migrations);
  const site = await seedStarterSite(store, { name: "Bench", slug: `bench-${Date.now()}` });
  let nodes = (await store.currentNodeRefs(site.id)).length;
  const terms = (await store.listContentEntries(site.id))[0]?.terms;
  for (let i = 0; nodes < n; i++, nodes++)
    await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `post-${i}`,
      locale: "en",
      status: "published",
      title: `Post ${i}`,
      body: { format: "markdown", value: `# Post ${i}\n\n${"Some words of a post. ".repeat(60)}` },
      fields: {},
      tags: [],
      ...(terms ? { terms } : {}),
      author: actor,
    });
  return Response.json({ siteId: site.id, ...(await publish(env, site.id)) });
}

async function loadOnce(env: Env, siteId: string, mode: string, cold: boolean) {
  if (cold) packCache.clear();
  const c = zero();
  const { blobs, store } = storeOf(env, c);
  const t0 = performance.now();
  const site = (await store.getSite(siteId)) as Site;
  const snap = await store.getSnapshot(site.publishedSnapshotId as string);
  if (!snap) throw new Error("no published snapshot");
  let bodies = 0;
  let missing = 0;
  if (mode === "bundles") bodies = (await readOldBundle(blobs, snap))?.size ?? -1;
  else {
    const read = await store.readSnapshotPacks(snap, { fill: true });
    if (read === "legacy") throw new Error("legacy row");
    bodies = read.bodies.size;
    missing = read.missing.length;
  }
  const ms = performance.now() - t0;
  // read uncounted: not part of the load
  const g =
    mode === "bundles" ? undefined : (await readLayout(new R2BlobStore(env.BLOBS), siteId))?.g;
  return { mode, bodies, missing, ms, g, cache: packCache.bytes, ...c };
}

/**
 * In one request (one isolate, so one cache): a cold pack load, then one post retitled and
 * published, then the loads after it: bundles, and packs through the cache the first load filled.
 */
async function edit(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  await loadOnce(env, siteId, "packs", true);
  const store = storeOf(env, zero()).store;
  const post = (await store.listContentEntries(siteId, "posts"))[0] as ContentEntry;
  await store.updateContentEntry({ ...post, title: `${post.title} (edited)` });
  const published = await publish(env, siteId);
  const after = [
    await loadOnce(env, siteId, "bundles", false),
    await loadOnce(env, siteId, "packs", false),
  ];
  return Response.json({ ...published, after });
}

async function load(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const mode = url.searchParams.get("mode") ?? "packs";
  return Response.json(await loadOnce(env, siteId, mode, url.searchParams.get("cold") === "1"));
}

async function render(env: Env, url: URL): Promise<Response> {
  const siteId = url.searchParams.get("site") ?? "";
  const c = zero();
  const { store } = storeOf(env, c);
  const t0 = performance.now();
  const site = (await store.getSite(siteId)) as Site;
  const source = await SnapshotSource.open(store, site.publishedSnapshotId as string);
  const pages = (await source.pages()).length;
  const ms = performance.now() - t0;
  return Response.json({ pages, ms, ...c });
}

const routes: Record<string, (env: Env, url: URL) => Promise<Response>> = {
  "/seed": seed,
  "/edit": edit,
  "/load": load,
  "/render": render,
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
