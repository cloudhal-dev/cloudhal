/**
 * Render packs (RFC-0059 §2, phase 2a, #674; ADR-0060 decision 4): the bodies a renderer loads,
 * one object per leaf bucket of a snapshot's ref tree, so a one-node publish writes one pack.
 *
 * `packs/<siteId>/<leafHash>.json` is
 * `{"v":1,"bucket":h,"kinds":[…],"refs":[[id,kind,rev,hash],…],"bodies":[…]}`: the leaf's refs
 * of the {@link PACK_KINDS} kinds. Every leaf gets a pack, an empty one included, so a reader
 * never needs the leaf's refs to tell "nothing to load" from "missing".
 * A pack is keyed by its bucket's content hash, so every snapshot holding the bucket shares it. It
 * is a cache: `nodes/<hash>.json` stays the source of truth, and a pack whose `v`, `bucket` or
 * `kinds` does not match, or that is unreadable, counts as missing.
 *
 * This module is the format and the blob I/O; which leaves a snapshot has, the per-bucket fallback
 * and the publish-time skip are `packs-snapshot.ts`. Old position-cut bundles (`bundles.ts`) are
 * still read for rows without a tree, never written.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { BundleBudgetError, type BundleReadOptions } from "./bundles.ts";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import type { TreeRef } from "./snapshot-tree.ts";

/** Where packs live; the sweep (RFC-0059 §4, phase 3a) collects them, not a lifecycle rule. */
export const PACK_PREFIX = "packs/";
/** The pack format; a reader ignores packs of another version. */
export const PACK_VERSION = 1;
/** The node kinds a snapshot renderer loads, and so the kinds a pack holds (#642). */
export const PACK_KINDS: ReadonlySet<NodeRef["kind"]> = new Set<NodeRef["kind"]>([
  "site",
  "page",
  "contentEntry",
  "taxonomy",
  "term",
  "redirect",
  "menu",
  "asset",
]);
/** `kinds` as a pack records it: a pack written for another kind set counts as missing. */
const KINDS_TEXT = JSON.stringify([...PACK_KINDS].sort());

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const HASH = /^[0-9a-f]{64}$/;

/** The key of the pack of leaf bucket `bucketHash`; only validated parts reach it. */
export function packKey(siteId: string, bucketHash: string): string {
  if (!ID.test(siteId) || !HASH.test(bucketHash))
    throw new Error(`invalid pack key parts: ${siteId} ${bucketHash}`);
  return `${PACK_PREFIX}${siteId}/${bucketHash}.json`;
}

/** At most this many pack reads for a snapshot of `nodes` refs (one per non-empty leaf). */
export const packReads = (nodes: number): number => Math.min(256, nodes);

/** A leaf bucket of a snapshot's tree: its key, hash and number of refs (every kind). */
export interface PackLeaf {
  readonly key: string;
  readonly hash: string;
  readonly count: number;
}

/** A leaf with its refs, to write its pack. */
export interface PackSource {
  readonly hash: string;
  readonly refs: readonly TreeRef[];
}

export interface PackRead {
  /** Bodies by node hash (or what `keep` kept of them). */
  readonly bodies: Map<string, unknown>;
  /** Leaves whose pack is absent or does not match, in key order. */
  readonly missing: readonly PackLeaf[];
}

const toRef = (r: readonly unknown[]): NodeRef =>
  ({ id: r[0], kind: r[1], rev: r[2], hash: r[3] }) as NodeRef;

const isPackRef = (r: unknown): r is readonly [string, NodeRef["kind"], number, string] =>
  Array.isArray(r) &&
  r.length === 4 &&
  typeof r[0] === "string" &&
  PACK_KINDS.has(r[1]) &&
  typeof r[2] === "number" &&
  typeof r[3] === "string" &&
  HASH.test(r[3]);

/** The pack's refs and bodies, or undefined unless it is a well-formed pack of `bucket`. */
function parsePack(
  bytes: Uint8Array,
  bucket: string,
): { refs: NodeRef[]; bodies: unknown[] } | undefined {
  let parsed: { v?: unknown; bucket?: unknown; kinds?: unknown; refs?: unknown; bodies?: unknown };
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as typeof parsed;
  } catch {
    return undefined;
  }
  const { refs, bodies } = parsed;
  if (
    parsed.v !== PACK_VERSION ||
    parsed.bucket !== bucket ||
    JSON.stringify(parsed.kinds) !== KINDS_TEXT ||
    !Array.isArray(refs) ||
    !Array.isArray(bodies) ||
    refs.length !== bodies.length ||
    !refs.every(isPackRef)
  )
    return undefined;
  return { refs: refs.map(toRef), bodies };
}

/**
 * Reads the packs of `leaves`, `BLOB_CONCURRENCY` at a time. `maxNodes` is checked against the
 * leaves' ref counts before any read, `maxBytes` (with `spent`) before each pack is parsed; both
 * throw `BundleBudgetError`. A missing, unreadable or mismatching pack is reported in `missing`.
 */
export async function readPacks(
  blobs: BlobStore,
  siteId: string,
  leaves: readonly PackLeaf[],
  options: BundleReadOptions = {},
): Promise<PackRead> {
  const { maxBytes, maxNodes, keep } = options;
  const spent = options.spent ?? { bytes: 0 };
  const total = leaves.reduce((n, l) => n + l.count, 0);
  if (maxNodes !== undefined && total > maxNodes)
    throw new BundleBudgetError(`${total} nodes (more than ${maxNodes})`);
  const bodies = new Map<string, unknown>();
  const missing: PackLeaf[] = [];
  await eachLimited(leaves, BLOB_CONCURRENCY, async (leaf) => {
    const bytes = await blobs.get(packKey(siteId, leaf.hash)).catch(() => undefined);
    if (!bytes) {
      missing.push(leaf);
      return;
    }
    spent.bytes += bytes.byteLength;
    if (maxBytes !== undefined && spent.bytes > maxBytes)
      throw new BundleBudgetError(`more than ${maxBytes} bytes of bodies`);
    const pack = parsePack(bytes, leaf.hash);
    if (!pack) {
      missing.push(leaf);
      return;
    }
    for (const [i, ref] of pack.refs.entries()) {
      const kept = keep ? keep(pack.bodies[i], ref) : pack.bodies[i];
      if (kept !== undefined) bodies.set(ref.hash, kept);
    }
  });
  missing.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { bodies, missing };
}

/**
 * Writes one pack per source, `BLOB_CONCURRENCY` at a time. `body` returns a node's stored body as
 * JSON text (what `nodes/<hash>.json` holds), spliced in as it is. Returns the number written.
 */
export async function writePacks(
  blobs: BlobStore,
  siteId: string,
  sources: readonly PackSource[],
  body: (ref: NodeRef) => Promise<string>,
): Promise<number> {
  const encoder = new TextEncoder();
  await eachLimited(sources, BLOB_CONCURRENCY, async (source) => {
    const refs = source.refs.filter((r) => PACK_KINDS.has(r[1])).map((r) => toRef(r));
    const texts: string[] = [];
    for (const ref of refs) texts.push(await body(ref));
    const refsText = JSON.stringify(refs.map((r) => [r.id, r.kind, r.rev, r.hash]));
    const text = `{"v":${PACK_VERSION},"bucket":${JSON.stringify(source.hash)},"kinds":${KINDS_TEXT},"refs":${refsText},"bodies":[${texts.join(",")}]}`;
    await blobs.put(packKey(siteId, source.hash), encoder.encode(text), {
      contentType: "application/json",
    });
  });
  return sources.length;
}
