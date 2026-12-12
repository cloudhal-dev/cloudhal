/**
 * Test-only Worker for RFC-0059 2a (#674, pack groups) on workerd, with D1 and R2: publishes a
 * starter site cut into 16 groups (as a larger site would be), then a one-entry edit, then a
 * rollback, and reports which keys each step wrote and the pack ids that changed. `GET /load`
 * reads the published snapshot's packs through a fresh store and an empty cache.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  packCache,
  packGroups,
  readLayout,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
  writeLayout,
} from "@cloudhal/core-ts";
import { type BlobStore, migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";

interface Env {
  DB: D1Database;
  BLOBS: R2Bucket;
}

const actor = { kind: "human" as const, id: "user_packswrk01" };

/** The store, and every key it puts. */
function storeOf(env: Env) {
  const puts: string[] = [];
  const inner = new R2BlobStore(env.BLOBS);
  const blobs = new Proxy(inner, {
    get(target, prop) {
      if (prop === "put")
        return (key: string, ...rest: [Uint8Array, never]) => {
          puts.push(key);
          return target.put(key, ...rest);
        };
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as BlobStore;
  const sql = new D1Driver(env.DB);
  return { sql, puts, store: new SiteGraphStore({ sql, blobs }) };
}

async function leavesOf(sql: D1Driver, id: string) {
  const leaves = await snapshotLeaves(sql, id);
  if (!Array.isArray(leaves)) throw new Error(`snapshot ${id} has no tree`);
  return leaves;
}

/** Snapshot `id`'s pack ids under the site's layout. */
async function packIds(env: Env, sql: D1Driver, siteId: string, id: string): Promise<string[]> {
  const g = (await readLayout(new R2BlobStore(env.BLOBS), siteId))?.g ?? 1;
  return (await packGroups(await leavesOf(sql, id), g)).map((p) => p.id);
}

async function publish(env: Env, siteId: string, change?: (s: SiteGraphStore) => Promise<void>) {
  const { sql, puts, store } = storeOf(env);
  const before = (await store.getSite(siteId))?.publishedSnapshotId;
  await change?.(store);
  const snap = await store.createSnapshot(siteId, { actor, reason: "publish" });
  await store.publish((await store.getSite(siteId)) as Site, snap.id);
  const old = new Set(before ? await packIds(env, sql, siteId, before) : []);
  const changed = (await packIds(env, sql, siteId, snap.id)).filter((h) => !old.has(h));
  return { snapshotId: snap.id, puts, changed };
}

const routes: Record<string, (env: Env, url: URL) => Promise<unknown>> = {
  "/seed": async (env) => {
    const { sql, store } = storeOf(env);
    await migrate(sql, migrations);
    const site = await seedStarterSite(store, { name: "Packs", slug: `packs-${Date.now()}` });
    const probe = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const bytes = (await leavesOf(sql, probe.id)).reduce((n, l) => n + l.bytes, 0);
    await writeLayout(new R2BlobStore(env.BLOBS), site.id, { g: 16, bytes });
    return { siteId: site.id, ...(await publish(env, site.id)) };
  },
  "/edit": (env, url) =>
    publish(env, url.searchParams.get("site") ?? "", async (store) => {
      const site = url.searchParams.get("site") ?? "";
      const post = (await store.listContentEntries(site, "posts"))[0] as ContentEntry;
      await store.updateContentEntry({ ...post, title: `${post.title} (edited)` });
    }),
  "/rollback": async (env, url) => {
    const { puts, store } = storeOf(env);
    const site = (await store.getSite(url.searchParams.get("site") ?? "")) as Site;
    await store.rollback(site, url.searchParams.get("to") ?? "", actor);
    return { puts };
  },
  "/load": async (env, url) => {
    packCache.clear();
    const { store } = storeOf(env);
    const site = (await store.getSite(url.searchParams.get("site") ?? "")) as Site;
    const read = await store.readSnapshotPacks({
      id: site.publishedSnapshotId as string,
      siteId: site.id,
    });
    if (read === "legacy") throw new Error("legacy");
    return { bodies: read.bodies.size, missing: read.missing.length };
  },
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const route = routes[url.pathname];
    if (!route) return new Response("not found", { status: 404 });
    try {
      return Response.json(await route(env, url));
    } catch (e) {
      return new Response(e instanceof Error ? (e.stack ?? e.message) : String(e), { status: 500 });
    }
  },
};
