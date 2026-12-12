/**
 * Snapshot bundles (RFC-0010, ADR-0024): the bodies of a published snapshot as a few shard objects,
 * so the site Worker loads a site in one round of blob reads instead of one read per node.
 *
 * `bundles/<siteId>/<snapshotId>/<i>.json` holds the bodies of `snapshot.nodes[i·K … i·K+K−1]`, in
 * the snapshot's order, with their hashes (K = {@link BUNDLE_SHARD_NODES}). The shard count follows
 * from the number of refs, so there is no manifest and no contract change. Bundles are a cache:
 * `nodes/<hash>.json` stays the source of truth, and a reader that finds a missing, partial or
 * mismatching shard treats the whole bundle as absent.
 *
 * RFC-0059 2a (#674): render packs per leaf bucket (`packs.ts`) replace bundles. The store no
 * longer writes them; they are still read for snapshot rows without a tree, and old ones expire
 * by their lifecycle rule.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { readNodeBody } from "./node-bodies.ts";

/** Nodes per shard (RFC-0010 open question 1, default). */
export const BUNDLE_SHARD_NODES = 256;
/** The shard format; a reader ignores shards of another version. */
export const BUNDLE_VERSION = 1;
/** Where bundles live; `cloudhal deploy` expires this prefix (RFC-0010 §Retention). */
export const BUNDLE_PREFIX = "bundles/";

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;

export function bundleShardCount(snapshot: Pick<SnapshotV1, "nodes">): number {
  return Math.ceil(snapshot.nodes.length / BUNDLE_SHARD_NODES);
}

/** The key of shard `shard`; only validated ids reach it. */
export function bundleKey(siteId: string, snapshotId: string, shard: number): string {
  if (!ID.test(siteId) || !ID.test(snapshotId) || !Number.isInteger(shard) || shard < 0)
    throw new Error(`invalid bundle key parts: ${siteId} ${snapshotId} ${shard}`);
  return `${BUNDLE_PREFIX}${siteId}/${snapshotId}/${shard}.json`;
}

const shardRefs = (snapshot: SnapshotV1, shard: number): NodeRef[] =>
  snapshot.nodes.slice(shard * BUNDLE_SHARD_NODES, (shard + 1) * BUNDLE_SHARD_NODES);

/**
 * @deprecated RFC-0059 2a: nothing writes bundles any more (`writeSnapshotPacks`).
 *
 * Writes every shard of `snapshot`. `body` returns a node's stored body as JSON text (what
 * `nodes/<hash>.json` holds); bodies are spliced in as they are, never re-parsed.
 */
export async function writeSnapshotBundle(
  blobs: BlobStore,
  snapshot: SnapshotV1,
  body: (ref: NodeRef) => Promise<string>,
): Promise<void> {
  const shards = Array.from({ length: bundleShardCount(snapshot) }, (_, i) => i);
  const encoder = new TextEncoder();
  await eachLimited(shards, BLOB_CONCURRENCY, async (shard) => {
    const refs = shardRefs(snapshot, shard);
    const bodies: string[] = [];
    for (const ref of refs) bodies.push(await body(ref));
    const text = `{"v":${BUNDLE_VERSION},"snapshotId":${JSON.stringify(snapshot.id)},"shard":${shard},"hashes":${JSON.stringify(refs.map((r) => r.hash))},"bodies":[${bodies.join(",")}]}`;
    await blobs.put(bundleKey(snapshot.siteId, snapshot.id, shard), encoder.encode(text), {
      contentType: "application/json",
    });
  });
}

/**
 * RFC-0045 §2 "Purges": a streaming read. Budgets are checked before each shard is parsed, so a
 * bundle too large for the isolate fails loudly (`BundleBudgetError`) instead of running it out
 * of memory; `keep` reduces each body as its shard is parsed (`undefined` drops it).
 */
export interface BundleReadOptions {
  /** More shard bytes than this: `BundleBudgetError`, before the shard that would pass it. */
  readonly maxBytes?: number | undefined;
  /** A snapshot of more nodes than this: `BundleBudgetError`, before any shard is read. */
  readonly maxNodes?: number | undefined;
  /** What to keep of each body (default: the body). */
  readonly keep?: ((body: unknown, ref: NodeRef) => unknown) | undefined;
  /**
   * Read these refs' bodies from their blobs (the snapshot's site key, then `nodes/<hash>.json`)
   * instead of the shards, with the same budgets and `keep`, at most `BLOB_CONCURRENCY` at a time;
   * a missing body throws.
   */
  readonly only?: readonly NodeRef[] | undefined;
  /** A running byte total shared across reads, so `maxBytes` bounds them all together. */
  readonly spent?: { bytes: number } | undefined;
}

/** A bundle read passed `BundleReadOptions.maxBytes` or `maxNodes`. */
export class BundleBudgetError extends Error {}

/**
 * The snapshot's bodies by node hash (or what `options.keep` keeps of them), or `undefined` unless
 * every shard is there and matches the snapshot (version, snapshot id, the refs' hashes in order).
 * Never throws for a bad bundle, so the caller falls back to `nodes/<hash>.json`; only a passed
 * budget throws (`BundleBudgetError`).
 */
export async function readSnapshotBundle(
  blobs: BlobStore,
  snapshot: SnapshotV1,
  options: BundleReadOptions = {},
): Promise<Map<string, unknown> | undefined> {
  if (options.only) return readNodeBodies(blobs, snapshot.siteId, options.only, options);
  const count = bundleShardCount(snapshot);
  if (count === 0) return undefined;
  const { maxBytes, maxNodes, keep } = options;
  const spent = options.spent ?? { bytes: 0 };
  if (maxNodes !== undefined && snapshot.nodes.length > maxNodes)
    throw new BundleBudgetError(`${snapshot.nodes.length} nodes (more than ${maxNodes})`);
  const bodies = new Map<string, unknown>();
  let complete = true;
  const decoder = new TextDecoder();
  try {
    await eachLimited(
      Array.from({ length: count }, (_, i) => i),
      BLOB_CONCURRENCY,
      async (shard) => {
        if (!complete) return;
        const bytes = await blobs.get(bundleKey(snapshot.siteId, snapshot.id, shard));
        if (!bytes) {
          complete = false;
          return;
        }
        spent.bytes += bytes.byteLength;
        if (maxBytes !== undefined && spent.bytes > maxBytes)
          throw new BundleBudgetError(`more than ${maxBytes} bytes of bodies`);
        const parsed = JSON.parse(decoder.decode(bytes)) as {
          v?: unknown;
          snapshotId?: unknown;
          shard?: unknown;
          hashes?: unknown;
          bodies?: unknown;
        };
        const refs = shardRefs(snapshot, shard);
        const hashes = parsed.hashes;
        const list = parsed.bodies;
        if (
          parsed.v !== BUNDLE_VERSION ||
          parsed.snapshotId !== snapshot.id ||
          parsed.shard !== shard ||
          !Array.isArray(hashes) ||
          !Array.isArray(list) ||
          hashes.length !== refs.length ||
          list.length !== refs.length ||
          refs.some((r, i) => r.hash !== hashes[i])
        ) {
          complete = false;
          return;
        }
        for (const [i, r] of refs.entries()) {
          const kept = keep ? keep(list[i], r) : list[i];
          if (kept !== undefined) bodies.set(r.hash, kept);
        }
      },
    );
  } catch (e) {
    if (e instanceof BundleBudgetError) throw e;
    return undefined; // unreadable or unparsable shard: the bundle is absent
  }
  return complete ? bodies : undefined;
}

/** `only`: bodies node by node, budgets checked before each parse (`readSnapshotBundle`). */
async function readNodeBodies(
  blobs: BlobStore,
  siteId: string,
  refs: readonly NodeRef[],
  options: BundleReadOptions,
): Promise<Map<string, unknown>> {
  const { maxBytes, maxNodes, keep } = options;
  const spent = options.spent ?? { bytes: 0 };
  if (maxNodes !== undefined && refs.length > maxNodes)
    throw new BundleBudgetError(`${refs.length} nodes (more than ${maxNodes})`);
  const out = new Map<string, unknown>();
  const decoder = new TextDecoder();
  await eachLimited([...refs], BLOB_CONCURRENCY, async (ref) => {
    const bytes = await readNodeBody(blobs, siteId, ref.hash);
    if (!bytes) throw new Error(`node body ${ref.hash} not found`);
    spent.bytes += bytes.byteLength;
    if (maxBytes !== undefined && spent.bytes > maxBytes)
      throw new BundleBudgetError(`more than ${maxBytes} bytes of bodies`);
    const body = JSON.parse(decoder.decode(bytes)) as unknown;
    const kept = keep ? keep(body, ref) : body;
    if (kept !== undefined) out.set(ref.hash, kept);
  });
  return out;
}
