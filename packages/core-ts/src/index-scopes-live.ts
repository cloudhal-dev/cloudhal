/**
 * What a publish's index write (#762, `index-scopes-write.ts`) reads of the published snapshot:
 * its leaves, every entry's node hash (its tree), its index root and its whole `routes` scope (rows
 * are small; a publish reads them once to know what each unchanged entry is). Undefined when the
 * published snapshot has no tree, no root or a `routes` pack is missing: the write then builds
 * every scope.
 */
import type { EntryRoute } from "./entry-record.ts";
import { type IndexRoot, indexRootId, parseRoot, parseRoutesPack } from "./index-scopes.ts";
import { packBytes } from "./packs.ts";
import { indexCacheKey, type PackCache, packCache } from "./packs-cache.ts";
import { indexKey } from "./packs-index.ts";
import type { PackLeaf } from "./packs-layout.ts";
import { type PackContext, snapshotLeafSources } from "./packs-snapshot.ts";

export interface LiveScopes {
  readonly root: IndexRoot;
  readonly leaves: readonly PackLeaf[];
  /** Every entry's route, by id. */
  readonly routes: ReadonlyMap<string, EntryRoute>;
  /** Every entry's node hash, by id. */
  readonly hashes: ReadonlyMap<string, string>;
}

/** A scoped index pack's bytes (through `cache`); undefined when absent. */
export async function scopedBytes(
  ctx: PackContext,
  siteId: string,
  id: string,
  cache: PackCache = packCache,
): Promise<Uint8Array | undefined> {
  const got = await packBytes(ctx.blobs, indexKey(siteId, id), indexCacheKey(id), cache);
  if (got && !got.cached) cache.set(indexCacheKey(id), got.bytes);
  return got?.bytes;
}

export async function liveScopes(
  ctx: PackContext,
  siteId: string,
  since: string,
): Promise<LiveScopes | undefined> {
  const sources = await snapshotLeafSources(ctx.sql, since, undefined);
  if (!sources) return undefined;
  const rootId = await indexRootId(sources.leaves);
  const bytes = await scopedBytes(ctx, siteId, rootId);
  const root = bytes && parseRoot(bytes, rootId);
  if (!root) return undefined;
  const routes = new Map<string, EntryRoute>();
  for (const id of root.routes.packs.values()) {
    const raw = await scopedBytes(ctx, siteId, id);
    const pack = raw && parseRoutesPack(raw, id);
    if (!pack) return undefined;
    for (const r of pack.rows) routes.set(r.id, r);
  }
  const hashes = new Map<string, string>();
  for (const leaf of sources.leaves)
    for (const r of leaf.refs) if (r[1] === "contentEntry") hashes.set(r[0], r[3]);
  return { root, leaves: sources.leaves, routes, hashes };
}
