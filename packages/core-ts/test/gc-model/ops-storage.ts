/** The model's storage operations: export, import, push, pull, restore, packs and backfills (#787). */

import type { SqlDriver } from "@cloudhal/storage";
import { backfillBucketBlobs } from "../../src/bucket-blobs-backfill.ts";
import { writeSnapshotBundle } from "../../src/bundles.ts";
import { moveBodies } from "../../src/gc/move-bodies.ts";
import { writeScopedIndex } from "../../src/index-scopes-publish.ts";
import { globalBodyKey, nodeBodyPrefix } from "../../src/node-bodies.ts";
import { writeSnapshotIndex } from "../../src/packs-index-snapshot.ts";
import { deleteSiteData } from "../../src/site-delete.ts";
import { backfillSnapshotTrees } from "../../src/snapshot-backfill.ts";
import { copySite, exportSite, importSite, restoreBundle } from "../../src/sync.ts";
import { asUntreedRows } from "../legacy-rows.ts";
import type { Op } from "./ops-content.ts";
import type { Pair, World } from "./world.ts";

/** What the cron does after an import: trees for old rows, then media roots for new records. */
const jobs: Op = async (_w, p) => {
  const trees = await backfillSnapshotTrees(p.io.sql, p.io.blobs);
  const media = await backfillBucketBlobs(p.io.sql, p.io.blobs);
  return `${trees.sites.reduce((n, s) => n + s.rows, 0)} trees, ${media.scanned} records`;
};

const archive: Op = async (w, p, siteId) => {
  const bundle = w.chance(0.5)
    ? await exportSite(p.io, siteId)
    : await exportSite(p.io, siteId, { format: "cloudhal.site-bundle@2" });
  w.archives.push({ siteId, bundle });
  if (w.archives.length > 4) w.archives.shift();
  return `${bundle.snapshots.length} snapshots, ${Object.keys(bundle.blobs).length} bodies`;
};

const other = (w: World, p: Pair) => w.pairs.find((x) => x !== p);

/** An archive taken earlier, over whatever the site is now (`cloudhal import --replace`). */
const importArchive: Op = async (w, p, siteId) => {
  const a = w.pick(w.archives.filter((x) => x.siteId === siteId));
  if (!a) return undefined;
  await w.bringMedia(p);
  const r = await importSite(p.io, a.bundle, { mode: "replace" });
  return `${r.snapshots} snapshots, ${r.blobs} bodies`;
};

/**
 * The site to the other installation: a first copy (`bootstrap`), later ones over it. `copySite`
 * leaves out the bodies the target holds; an exported bundle carries them all.
 */
const push: Op = async (w, p, siteId) => {
  const to = other(w, p);
  if (!to) return undefined;
  const there = await to.store.getSite(siteId);
  const options = there ? ({ mode: "replace", published: "target" } as const) : {};
  const copy = w.chance(0.6);
  await w.bringMedia(to);
  const r = copy
    ? await copySite(p.io, to.io, siteId, options)
    : await importSite(to.io, await exportSite(p.io, siteId), options);
  if (!to.sites.includes(siteId)) to.sites.push(siteId);
  return `${copy ? "copy" : "bundle"} to ${to.name}: ${r.snapshots} snapshots, ${r.blobs} bodies`;
};

class TornError extends Error {}

/** `sql`, whose process dies once an import's tree records are in and before its snapshots are. */
const dyingAfterRecords = (sql: SqlDriver): SqlDriver => ({
  ...sql,
  batch: async (statements) => {
    const last = statements.findLastIndex((s) => s.sql.startsWith("INSERT INTO snapshot_buckets"));
    if (last < 0) return sql.batch(statements);
    await sql.batch(statements.slice(0, last + 1));
    throw new TornError();
  },
});

/**
 * A push that dies between two batches, as a large one can (`runBatches` in `sync.ts`): records
 * stamped now that no snapshot reaches, until the push is made again or a sweep takes them.
 */
const tornPush: Op = async (w, p, siteId) => {
  const to = other(w, p);
  if (!to || !(await to.store.getSite(siteId))) return undefined;
  const bundle = await exportSite(p.io, siteId);
  await w.bringMedia(to);
  try {
    const io = { ...to.io, sql: dyingAfterRecords(to.io.sql) };
    await importSite(io, bundle, { mode: "replace", published: "target" });
    return `to ${to.name}: whole`;
  } catch (e) {
    if (!(e instanceof TornError)) throw e;
    return `to ${to.name}: records alone`;
  }
};

/** `cloudhal import --revert`: the working copy becomes one of the site's snapshots again. */
const restore: Op = async (w, p, siteId) => {
  const s = w.pick([...p.snapshots].filter(([, k]) => k.siteId === siteId));
  const into = s && (await p.store.snapshotRefs.header(s[0]))?.squashedInto;
  const snapshot = s && (await p.store.getSnapshot(into ?? s[0]));
  if (!snapshot) return undefined;
  await w.bringMedia(p);
  await importSite(p.io, await restoreBundle(p.io, snapshot), { mode: "replace" });
  return snapshot.id;
};

/** The site deleted whole, then an archive of it brought back: old snapshots under new rows. */
const wipe: Op = async (w, p, siteId) => {
  const a = w.pick(w.archives.filter((x) => x.siteId === siteId));
  if (!a) return undefined;
  await deleteSiteData(p.io, siteId);
  forget(p, siteId);
  await w.bringMedia(p);
  const r = await importSite(p.io, a.bundle);
  return `${r.snapshots} snapshots, ${r.blobs} bodies back`;
};

export function forget(p: Pair, siteId: string): void {
  for (const [id, k] of p.snapshots) if (k.siteId === siteId) p.snapshots.delete(id);
  for (const [id, k] of p.pinned) if (k.siteId === siteId) p.pinned.delete(id);
}

/** Every cache under the site goes (an R2 lifecycle rule, an operator), then a rebuild. */
const caches: Op = async (w, p, siteId) => {
  const live = (await p.store.getSite(siteId))?.publishedSnapshotId;
  const snapshot = live && (await p.store.getSnapshot(live));
  if (!snapshot) return undefined;
  if (w.chance(0.6))
    for (const prefix of ["packs", "index", "bundles"])
      for (const key of await p.io.blobs.list(`${prefix}/${siteId}/`)) await p.io.blobs.delete(key);
  const packs = await p.store.writeSnapshotPacks(snapshot);
  const index = w.chance(0.5)
    ? await writeSnapshotIndex(p.io, snapshot)
    : await writeScopedIndex(p.io, snapshot);
  await writeSnapshotBundle(p.io.blobs, snapshot, async (ref) =>
    JSON.stringify(await p.store.readSnapshotNode(ref, siteId)),
  );
  await p.store.refreshSearch(siteId, { full: true });
  return `${packs} packs, ${index} index packs`;
};

const move: Op = async (_w, p, siteId) => {
  for (let i = 0; i < 200; i++) {
    const r = await moveBodies({ ...p.io, siteId });
    if (!r.more) return `${r.pass.copied} copied, ${r.pass.present} there`;
  }
  throw new Error("move-bodies did not finish");
};

/** Whether the squash has folded one here: then the site is past every state an old build left. */
export async function hasFolded(p: Pair, siteId: string): Promise<boolean> {
  const row = await p.raw.sql.get(
    "SELECT 1 FROM snapshots WHERE site_id = ? AND squashed_into IS NOT NULL LIMIT 1",
    [siteId],
  );
  return row !== undefined;
}

/**
 * The site's snapshots so far as they are without a history: written before `node_history` (its
 * table started empty) or before `snapshots.published`, or imported beside a parent nobody has.
 * Their buckets alone name their bodies, and the squash folds none of them.
 */
export async function withoutHistory(p: Pair, siteId: string): Promise<void> {
  const { sql } = p.raw;
  await sql.run("UPDATE snapshots SET published = NULL WHERE site_id = ?", [siteId]);
  await sql.run("DELETE FROM node_history WHERE site_id = ?", [siteId]);
}

/**
 * The installation as 0.13 left it: every body under the global key, snapshots without trees, no
 * bucket or sweep state, no node history (its table starts empty) and no record of what was live
 * (so the squash folds none of it). The backfill, `--move-bodies` and site-keyed writes then run
 * over it.
 */
export async function asLegacy(p: Pair, siteId: string): Promise<void> {
  const { sql, blobs } = p.raw;
  const ids = await sql.all<{ id: string }>("SELECT id FROM snapshots WHERE site_id = ?", [siteId]);
  await asUntreedRows(
    p.store,
    sql,
    ids.map((r) => r.id),
  );
  await withoutHistory(p, siteId);
  for (const table of ["snapshot_buckets", "bucket_blobs", "gc_objects", "gc_state"])
    await sql.run(`DELETE FROM ${table} WHERE site_id = ?`, [siteId]);
  const prefix = nodeBodyPrefix(siteId);
  for (const key of await blobs.list(prefix)) {
    const hash = key.slice(prefix.length, -".json".length);
    await blobs.put(globalBodyKey(hash), (await blobs.get(key)) as Uint8Array);
    await blobs.delete(key);
  }
}

/** In the sweep's model alone: a new operation moves every seed, and the dirty set's breaks are rare. */
export const TORN_OPS: Record<string, { weight: number; run: Op }> = {
  tornPush: { weight: 1.5, run: tornPush },
};

export const STORAGE_OPS: Record<string, { weight: number; run: Op }> = {
  jobs: { weight: 3, run: jobs },
  export: { weight: 2, run: archive },
  importArchive: { weight: 2, run: importArchive },
  push: { weight: 4, run: push },
  restore: { weight: 1, run: restore },
  wipe: { weight: 0.5, run: wipe },
  caches: { weight: 2, run: caches },
  moveBodies: { weight: 1.5, run: move },
};
