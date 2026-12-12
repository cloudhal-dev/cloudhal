/**
 * The publish-time write of a snapshot's index scopes (#762; the build is
 * `index-scopes-write.ts`): the packs the published snapshot lacks, then the root, then the
 * pointer's cuts. Bodies come from what the publish has at hand (`known`), else
 * `nodes/<hash>.json`.
 */
import type { ContentEntry, NodeRef, Page, Site, Term } from "@cloudhal/core-contracts";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { entryRecord } from "./entry-record.ts";
import { encodeRoot } from "./index-scopes.ts";
import { liveScopes } from "./index-scopes-live.ts";
import { type BuiltScopes, buildScopes } from "./index-scopes-write.ts";
import { toRef } from "./packs.ts";
import { indexBytes, putIndexPack } from "./packs-index.ts";
import {
  groupCount,
  type IndexCut,
  nextIndexCut,
  readLayout,
  writeLayout,
} from "./packs-layout.ts";
import {
  leafBytes,
  type PackBundleArgs,
  type PackContext,
  type PackSnapshot,
  type PackSources,
  packSourcesOf,
  snapshotLeafSources,
  storedText,
} from "./packs-snapshot.ts";

/** The site node, its pages and its terms, parsed from their stored bodies. */
export async function baseNodes(
  sources: PackSources,
  text: (ref: NodeRef) => Promise<string>,
): Promise<{ site: Site; pages: Page[]; terms: Term[] }> {
  const of = async <T>(kind: string): Promise<T[]> => {
    const out: T[] = [];
    for (const leaf of sources.leaves)
      for (const r of leaf.refs) if (r[1] === kind) out.push(JSON.parse(await text(toRef(r))) as T);
    return out;
  };
  const [site] = await of<Site>("site");
  if (!site) throw new Error("snapshot has no site node");
  return { site, pages: await of<Page>("page"), terms: await of<Term>("term") };
}

/**
 * Writes `built`'s packs, then its root, then the pointer's scope cuts (and 2b's `index` cut for
 * readers from before scopes) when they moved. Returns the packs written.
 */
export async function putScopes(
  ctx: PackContext,
  siteId: string,
  input: { built: BuiltScopes; indexBytes: number; leafBytes: number },
): Promise<number> {
  const { built } = input;
  await eachLimited([...built.packs], BLOB_CONCURRENCY, ([id, bytes]) =>
    putIndexPack(ctx.blobs, siteId, id, bytes),
  );
  await putIndexPack(ctx.blobs, siteId, built.root.id, encodeRoot(built.root));
  const before = await readLayout(ctx.blobs, siteId);
  const v1 = nextIndexCut(before?.index, input.indexBytes).cut;
  const index: IndexCut = { g: v1.g, bytes: v1.bytes, ...built.cuts };
  if (JSON.stringify(index) !== JSON.stringify(before?.index)) {
    const bytes = before?.bytes ?? input.leafBytes;
    await writeLayout(ctx.blobs, siteId, { g: before?.g ?? groupCount(bytes), bytes, index });
  }
  return built.packs.size + 1;
}

/** What `writeScopedIndex` writes from. */
export interface ScopedWriteOptions {
  readonly known?: PackBundleArgs[0];
  readonly loaded?: PackBundleArgs[1];
  /** The published snapshot: only the packs it lacks are written. */
  readonly since?: string | undefined;
  /** The write's instant: the root keeps the gate instants after it. */
  readonly now?: number | undefined;
}

/** Builds and writes `snapshot`'s index scopes; returns the packs written (the root included). */
export async function writeScopedIndex(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: ScopedWriteOptions = {},
): Promise<number> {
  const sources = options.loaded
    ? packSourcesOf(options.loaded, undefined)
    : await snapshotLeafSources(ctx.sql, snapshot.id, undefined);
  if (!sources) return 0;
  const text = storedText(ctx, snapshot.siteId, options.known);
  const live =
    options.since && options.since !== snapshot.id
      ? await liveScopes(ctx, snapshot.siteId, options.since)
      : undefined;
  const before = await readLayout(ctx.blobs, snapshot.siteId);
  const built = await buildScopes({
    sources,
    ...(await baseNodes(sources, text)),
    inputOf: async (ref) => {
      const entry = JSON.parse(await text(ref)) as ContentEntry;
      return { entry, record: entryRecord(entry) };
    },
    baseText: text,
    live,
    cuts: before?.index,
    now: options.now ?? Date.now(),
  });
  return putScopes(ctx, snapshot.siteId, {
    built,
    indexBytes: indexBytes(sources.leaves),
    leafBytes: leafBytes(sources.leaves),
  });
}
