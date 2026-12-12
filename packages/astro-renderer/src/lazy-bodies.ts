/**
 * Reading a lazy snapshot's entry bodies (RFC-0059 §3, phase 2b, #675): an entry page's one body
 * (through the edge cache on the Site Worker), the feed's newest items, and the entries a query
 * needs because their records left a queried field out. Bodies come by hash through core-ts's
 * `readBodies` (the isolate's cache first).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  BODY_CACHE_BYTES,
  BODY_READS_PER_REQUEST,
  type BodyReads,
  BundleBudgetError,
  bodyReads,
  type EdgeBodyCache,
  readBodies,
} from "@cloudhal/core-ts";
import type { BlobStore } from "@cloudhal/storage";
import type { FieldEntryQuery } from "./entry-query.ts";
import { IndexFieldMissingError, queriedFields, recordOf, recordsMissing } from "./lazy-entries.ts";

export interface FullEntriesOptions {
  /** The snapshot's site: bodies are read by its key and the global one (RFC-0059 §4.3). */
  readonly siteId: string;
  readonly reads?: BodyReads | undefined;
  /** Used for a single body only, at most two calls a request (`EDGE_CALLS_PER_REQUEST`). */
  readonly edge?: EdgeBodyCache | undefined;
  readonly maxBytes?: number | undefined;
  readonly maxBlobReads?: number | undefined;
}

/** `entries` in the same order, each record replaced by its full entry (read by hash). */
export async function fullEntries(
  blobs: BlobStore,
  entries: readonly ContentEntry[],
  options: FullEntriesOptions,
): Promise<ContentEntry[]> {
  const hashes = entries.flatMap((e) => {
    const meta = recordOf(e);
    return meta ? [meta.hash] : [];
  });
  if (hashes.length === 0) return [...entries];
  const bodies = await readBodies(blobs, hashes, options);
  return entries.map((e) => {
    const meta = recordOf(e);
    const body = meta && bodies.get(meta.hash);
    return body ? (body as ContentEntry) : e;
  });
}

/** What a query reads, with the records that left a queried field out read in full. */
export interface QueryBodies {
  readonly candidates: readonly ContentEntry[];
  readonly published: readonly ContentEntry[];
  /** Ids of the entries read in full (their cached resolved values are stale). */
  readonly upgraded: readonly string[];
}

/**
 * The query's entries, records that left out a field it conditions or orders on read in full,
 * within `BODY_CACHE_BYTES` and `BODY_READS_PER_REQUEST`; past either, `IndexFieldMissingError`.
 */
export async function queryBodies(
  blobs: BlobStore,
  q: FieldEntryQuery,
  input: {
    siteId: string;
    candidates: readonly ContentEntry[];
    published: readonly ContentEntry[];
  },
): Promise<QueryBodies> {
  const { siteId, candidates, published } = input;
  const fields = queriedFields(q);
  const need = recordsMissing([...candidates, ...published], fields);
  if (need.length === 0) return { candidates, published, upgraded: [] };
  const unique = [...new Map(need.map((e) => [e.id, e])).values()];
  let full: ContentEntry[];
  try {
    full = await fullEntries(blobs, unique, {
      siteId,
      reads: bodyReads(),
      maxBytes: BODY_CACHE_BYTES,
      maxBlobReads: BODY_READS_PER_REQUEST,
    });
  } catch (error) {
    if (!(error instanceof BundleBudgetError)) throw error;
    const missing = fields.filter((f) => need.some((e) => recordOf(e)?.omitted.has(f)));
    throw new IndexFieldMissingError(missing, error.message);
  }
  const byId = new Map(full.map((e) => [e.id, e]));
  const swap = (list: readonly ContentEntry[]) => list.map((e) => byId.get(e.id) ?? e);
  return {
    candidates: swap(input.candidates),
    published: swap(input.published),
    upgraded: [...byId.keys()],
  };
}
