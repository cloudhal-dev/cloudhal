/**
 * Entry bodies read by hash (RFC-0059 §3, phase 2b, #675): what a lazy Site Worker reads when a
 * route needs an entry's body (an entry page, the feed's newest items, a query on a field the
 * index left out). Each body comes from the isolate's cache (`body:<hash>`, shared with packs and
 * dropped before them), then the edge cache when the caller passes one (the Cache API on
 * Cloudflare, used for single reads only), then the blob: `nodes/<hash>.json` and
 * `nodes/<siteId>/<hash>.json`, in `BODY_KEY_ORDER` (RFC-0059 §4.3). Bytes are cached, never parsed
 * values, so every caller parses its own copy.
 */
import type { BlobStore } from "@cloudhal/storage";
import { BundleBudgetError } from "./bundles.ts";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { globalBodyKey, readNodeBody } from "./node-bodies.ts";
import { bodyCacheKey, type PackCache, packCache } from "./packs-cache.ts";

/** RFC-0059 §8: the bytes of bodies one request may read for a query on an omitted field. */
export const BODY_CACHE_BYTES = 16 * 1024 * 1024;
/** Blob reads of bodies one request may make for such a query (R2 calls count toward 1,000). */
export const BODY_READS_PER_REQUEST = 200;
/** Cache API calls one request may make for bodies: they count toward the 50-subrequest limit. */
export const EDGE_CALLS_PER_REQUEST = 2;

/** The edge cache of bodies by hash (the Cache API on Cloudflare); `put` must not throw. */
export interface EdgeBodyCache {
  get(hash: string): Promise<Uint8Array | undefined>;
  put(hash: string, bytes: Uint8Array): void;
}

/** What one request has spent on body reads. */
export interface BodyReads {
  /** Body blob reads (a body found only under the second key of `BODY_KEY_ORDER` costs two). */
  blobs: number;
  /** Edge cache calls (`get` and `put`). */
  edge: number;
  /** Bytes of bodies read, from any layer. */
  bytes: number;
}

export const bodyReads = (): BodyReads => ({ blobs: 0, edge: 0, bytes: 0 });

export interface ReadBodiesOptions {
  /**
   * The site whose bodies these are: its key is read too, in `BODY_KEY_ORDER` (RFC-0059 §4.3).
   * Left out, only the global key is read; the renderer passes it from #765's second half on,
   * before B2 (#766) writes site keys.
   */
  readonly siteId?: string | undefined;
  readonly cache?: PackCache | undefined;
  readonly edge?: EdgeBodyCache | undefined;
  /** The request's spend so far, updated as bodies are read. */
  readonly reads?: BodyReads | undefined;
  /** Throw `BundleBudgetError` before passing either (a query's allowance). */
  readonly maxBytes?: number | undefined;
  readonly maxBlobReads?: number | undefined;
}

const HASH = /^[0-9a-f]{64}$/;

/** One body's bytes: the cache, the edge cache (a single read with calls left), the blob. */
async function bodyBytes(
  blobs: BlobStore,
  hash: string,
  options: ReadBodiesOptions & { readonly single: boolean; readonly reads: BodyReads },
): Promise<Uint8Array> {
  const cache = options.cache ?? packCache;
  const key = bodyCacheKey(hash);
  const hit = cache.get(key);
  if (hit) return hit;
  const { reads, edge } = options;
  const useEdge = edge && options.single && reads.edge + 2 <= EDGE_CALLS_PER_REQUEST;
  if (useEdge) {
    reads.edge++;
    const fromEdge = await edge.get(hash).catch(() => undefined);
    if (fromEdge) {
      cache.set(key, fromEdge);
      return fromEdge;
    }
  }
  const onRead = () => {
    if (options.maxBlobReads !== undefined && reads.blobs >= options.maxBlobReads)
      throw new BundleBudgetError(`more than ${options.maxBlobReads} body reads`);
    reads.blobs++;
  };
  let bytes: Uint8Array | null;
  if (options.siteId !== undefined)
    bytes = await readNodeBody(blobs, options.siteId, hash, { onRead });
  else {
    onRead();
    bytes = await blobs.get(globalBodyKey(hash));
  }
  if (!bytes) throw new Error(`node body ${hash} not found`);
  cache.set(key, bytes);
  if (useEdge) {
    reads.edge++;
    edge.put(hash, bytes);
  }
  return bytes;
}

/**
 * The bodies of `hashes`, parsed, by hash; `BLOB_CONCURRENCY` at a time. Throws for a missing body,
 * and `BundleBudgetError` past `maxBytes` or `maxBlobReads`.
 */
export async function readBodies(
  blobs: BlobStore,
  hashes: Iterable<string>,
  options: ReadBodiesOptions = {},
): Promise<Map<string, unknown>> {
  const todo = [...new Set(hashes)].filter((h) => HASH.test(h));
  const reads = options.reads ?? bodyReads();
  const out = new Map<string, unknown>();
  const decoder = new TextDecoder();
  const single = todo.length === 1;
  await eachLimited(todo, BLOB_CONCURRENCY, async (hash) => {
    const bytes = await bodyBytes(blobs, hash, { ...options, single, reads });
    reads.bytes += bytes.byteLength;
    if (options.maxBytes !== undefined && reads.bytes > options.maxBytes)
      throw new BundleBudgetError(`more than ${options.maxBytes} bytes of bodies`);
    out.set(hash, JSON.parse(decoder.decode(bytes)) as unknown);
  });
  return out;
}
