/**
 * Snapshot ref trees (RFC-0059 §1.1, phase 1b, #672): the format, built and read in memory.
 *
 * A snapshot's refs are split into at most 256 buckets. A node's bucket is the first byte of
 * `sha256(nodeId)`, so a node never changes bucket and an edit rewrites one bucket of about N/256
 * refs instead of the whole list.
 * - A bucket is canonical JSON `{"refs":[[id,kind,rev,hash,bytes],…],"v":1}`, sorted by id. `bytes`
 *   is the UTF-8 length of the node's canonical JSON, so budgets need no body read.
 * - A bucket over `BUCKET_MAX_REFS` is split by the second byte into a sub-manifest
 *   `{"buckets":[…],"v":1}`. Entries in the sub-manifest have depth 1.
 * - The manifest is `{"buckets":[[key,hash,count,bytes,depth],…],"v":"tree/1"}`. It lists only the
 *   non-empty buckets, sorted by key, and is stored inline in the snapshot row. Its SHA-256 is the
 *   snapshot's `root`, so equal roots mean equal ref sets.
 *
 * Storage is `snapshot-tree-sql.ts`. This module does no I/O.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { canonicalJson, sha256Hex } from "./hash.ts";

export const TREE_FORMAT = "tree/1";
/** Refs a bucket holds before it is split by the second byte (≈600 KB, under D1's 2 MB). */
export const BUCKET_MAX_REFS = 4096;

/** A ref as a bucket stores it. */
export type TreeRef = readonly [
  id: string,
  kind: NodeRef["kind"],
  rev: number,
  hash: string,
  bytes: number,
];
/** `[key, hash, count, bytes, depth]`: depth 1 is a bucket of refs, depth 2 a sub-manifest. */
export type TreeEntry = readonly [
  key: string,
  hash: string,
  count: number,
  bytes: number,
  depth: 1 | 2,
];

export interface Manifest {
  readonly v: typeof TREE_FORMAT;
  readonly buckets: readonly TreeEntry[];
}
export interface LeafRecord {
  readonly v: 1;
  readonly refs: readonly TreeRef[];
}
export interface SubManifestRecord {
  readonly v: 1;
  readonly buckets: readonly TreeEntry[];
}
export type TreeRecord = LeafRecord | SubManifestRecord;

/** A record to store in `snapshot_buckets`, keyed by its hash. */
export interface BucketWrite {
  readonly hash: string;
  readonly body: string;
  readonly refs: number;
  readonly bytes: number;
}

/** A tree read back: the manifest and every leaf, by key (2 hex characters, or 4 when split). */
export interface LoadedTree {
  readonly manifest: Manifest;
  /** Leaf refs by leaf key, in id order. */
  readonly leaves: ReadonlyMap<string, readonly TreeRef[]>;
  /** Leaf hashes by leaf key. */
  readonly leafHashes: ReadonlyMap<string, string>;
}

export interface BuiltTree {
  readonly root: string;
  /** The manifest text, stored in `snapshots.tree`. */
  readonly tree: string;
  readonly nodeCount: number;
  readonly bodyBytes: number;
  /** Records the parent tree does not hold; written with `INSERT OR IGNORE`. */
  readonly writes: readonly BucketWrite[];
  /**
   * The tree as `loadTree` would read it back: the next write's base without a read. Of a patched
   * tree ({@link patchTree}) the leaves are those of the buckets it built, and no others.
   */
  readonly loaded: LoadedTree;
}

/** What building collects: the records to write and every leaf. */
interface Sink {
  readonly writes: BucketWrite[];
  readonly leaves: Map<string, readonly TreeRef[]>;
  readonly leafHashes: Map<string, string>;
}

export const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** The first two bytes of `sha256(id)` as four hex characters. */
export async function idKey(id: string): Promise<string> {
  return (await sha256Hex(id)).slice(0, 4);
}

export const isLeaf = (record: TreeRecord): record is LeafRecord => "refs" in record;

export function toNodeRef(ref: TreeRef): NodeRef {
  return { id: ref[0], kind: ref[1], rev: ref[2], hash: ref[3] };
}

/** Byte length of a body as stored (UTF-8). */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Every leaf ref of a loaded tree, sorted by id (the order of Snapshot v1 `nodes`). */
export function treeRefs(tree: LoadedTree): TreeRef[] {
  return [...tree.leaves.values()].flat().sort((a, b) => byId({ id: a[0] }, { id: b[0] }));
}

/** Key prefixes the parent already knows, so only new ids are hashed. */
function knownKeys(parent: LoadedTree | undefined): Map<string, string> {
  const keys = new Map<string, string>();
  if (!parent) return keys;
  for (const [key, refs] of parent.leaves) for (const ref of refs) keys.set(ref[0], key);
  return keys;
}

async function encode(record: TreeRecord, refs: number, bytes: number): Promise<BucketWrite> {
  const body = canonicalJson(record);
  return { hash: await sha256Hex(body), body, refs, bytes };
}

const sum = (refs: readonly TreeRef[]): number => refs.reduce((n, r) => n + r[4], 0);

const sameRefs = (a: readonly TreeRef[], b: readonly TreeRef[] | undefined): boolean =>
  b !== undefined &&
  a.length === b.length &&
  a.every((r, i) => {
    const o = b[i] as TreeRef;
    return r[0] === o[0] && r[1] === o[1] && r[2] === o[2] && r[3] === o[3] && r[4] === o[4];
  });

interface LeafPlan {
  readonly key: string;
  readonly refs: readonly TreeRef[];
}

/** One leaf: reused from the parent when its refs are equal, else encoded and written. */
async function leafEntry(
  leaf: LeafPlan,
  parent: LoadedTree | undefined,
  sink: Sink,
): Promise<TreeEntry> {
  const bytes = sum(leaf.refs);
  sink.leaves.set(leaf.key, leaf.refs);
  const reused = sameRefs(leaf.refs, parent?.leaves.get(leaf.key))
    ? parent?.leafHashes.get(leaf.key)
    : undefined;
  if (reused !== undefined) {
    sink.leafHashes.set(leaf.key, reused);
    return [leaf.key, reused, leaf.refs.length, bytes, 1];
  }
  const write = await encode({ v: 1, refs: leaf.refs }, leaf.refs.length, bytes);
  sink.writes.push(write);
  sink.leafHashes.set(leaf.key, write.hash);
  return [leaf.key, write.hash, leaf.refs.length, bytes, 1];
}

/** Groups refs by the first `chars` hex characters of their key. */
function groupBy(
  refs: readonly TreeRef[],
  keys: ReadonlyMap<string, string>,
  chars: number,
): Map<string, TreeRef[]> {
  const groups = new Map<string, TreeRef[]>();
  for (const ref of refs) {
    const key = (keys.get(ref[0]) as string).slice(0, chars);
    const group = groups.get(key);
    if (group) group.push(ref);
    else groups.set(key, [ref]);
  }
  return groups;
}

/** A top-level bucket: one leaf, or a sub-manifest of leaves by the second byte. */
async function topEntry(
  key: string,
  refs: TreeRef[],
  context: { parent: LoadedTree | undefined; keys: Map<string, string>; maxRefs: number },
  sink: Sink,
): Promise<TreeEntry> {
  if (refs.length <= context.maxRefs) return leafEntry({ key, refs }, context.parent, sink);
  // Split: every id in it needs its second byte, which a depth-1 parent leaf did not record.
  for (const ref of refs)
    if ((context.keys.get(ref[0]) as string).length < 4)
      context.keys.set(ref[0], await idKey(ref[0]));
  const entries: TreeEntry[] = [];
  for (const [sub, subRefs] of [...groupBy(refs, context.keys, 4)].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    if (subRefs.length > context.maxRefs)
      throw new Error(
        `snapshot bucket ${sub} holds ${subRefs.length} refs, over ${context.maxRefs} at the second level`,
      );
    entries.push(await leafEntry({ key: sub, refs: subRefs }, context.parent, sink));
  }
  const count = refs.length;
  const bytes = sum(refs);
  const write = await encode({ v: 1, buckets: entries }, count, bytes);
  sink.writes.push(write);
  return [key, write.hash, count, bytes, 2];
}

/**
 * Builds the tree of `refs` (each with its `bytes`). Leaves equal to the parent's are reused; only
 * the others are in `writes`. `maxRefs` exists for tests; production uses `BUCKET_MAX_REFS`.
 */
export async function buildTree(
  refs: readonly TreeRef[],
  parent: LoadedTree | undefined,
  maxRefs = BUCKET_MAX_REFS,
): Promise<BuiltTree> {
  const keys = knownKeys(parent);
  for (const ref of refs) if (!keys.has(ref[0])) keys.set(ref[0], await idKey(ref[0]));
  const sorted = [...refs].sort((a, b) => byId({ id: a[0] }, { id: b[0] }));
  const sink: Sink = { writes: [], leaves: new Map(), leafHashes: new Map() };
  const buckets: TreeEntry[] = [];
  const groups = [...groupBy(sorted, keys, 2)].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [key, group] of groups)
    buckets.push(await topEntry(key, group, { parent, keys, maxRefs }, sink));
  return finish(buckets, sink, parent);
}

/** The built tree of these top-level entries; `sink` holds what building them made. */
async function finish(
  buckets: readonly TreeEntry[],
  sink: Sink,
  parent: LoadedTree | undefined,
): Promise<BuiltTree> {
  const tree = canonicalJson({ v: TREE_FORMAT, buckets } satisfies Manifest);
  // A record the parent's tree already holds (a sub-manifest built again unchanged) is not new.
  const known = new Set([
    ...(parent?.leafHashes.values() ?? []),
    ...(parent?.manifest.buckets.filter((e) => e[4] === 2).map((e) => e[1]) ?? []),
  ]);
  return {
    root: await sha256Hex(tree),
    tree,
    nodeCount: buckets.reduce((n, e) => n + e[2], 0),
    bodyBytes: buckets.reduce((n, e) => n + e[3], 0),
    writes: sink.writes.filter((w) => !known.has(w.hash)),
    loaded: {
      manifest: { v: TREE_FORMAT, buckets },
      leaves: sink.leaves,
      leafHashes: sink.leafHashes,
    },
  };
}

/** The top-level bucket of a node id: the first byte of its hash. */
export const topKeyOf = async (id: string): Promise<string> => (await idKey(id)).slice(0, 2);

/** A bucket to patch holds more or fewer refs than its manifest counts. */
export class PartialBucketError extends Error {
  constructor(key: string) {
    super(`snapshot bucket ${key} is not loaded in full`);
  }
}

/**
 * `base` with the refs of `changes` in place of its own (undefined: the node is gone), RFC-0059
 * amendment A2, #944. `base` needs the leaves of the buckets the changed ids fall in; every other
 * bucket keeps its entry unread. The answer is what {@link buildTree} makes of all the refs: the
 * same function builds each touched bucket from its whole list, so it splits, joins and vanishes
 * alike. Throws {@link PartialBucketError} when a touched bucket is not there in full.
 */
export async function patchTree(
  base: LoadedTree,
  changes: ReadonlyMap<string, TreeRef | undefined>,
  maxRefs = BUCKET_MAX_REFS,
): Promise<BuiltTree> {
  const keys = knownKeys(base);
  for (const id of changes.keys()) if (!keys.has(id)) keys.set(id, await idKey(id));
  const touched = new Map<string, TreeRef[]>();
  for (const id of changes.keys()) touched.set((keys.get(id) as string).slice(0, 2), []);
  const held = new Map<string, number>();
  for (const [key, refs] of base.leaves) {
    const top = key.slice(0, 2);
    held.set(top, (held.get(top) ?? 0) + refs.length);
    touched.get(top)?.push(...refs.filter((r) => !changes.has(r[0])));
  }
  for (const [id, ref] of changes)
    if (ref) touched.get((keys.get(id) as string).slice(0, 2))?.push(ref);
  const entries = new Map(base.manifest.buckets.map((e) => [e[0], e]));
  const sink: Sink = { writes: [], leaves: new Map(), leafHashes: new Map() };
  for (const [top, refs] of touched) {
    if ((held.get(top) ?? 0) !== (entries.get(top)?.[2] ?? 0)) throw new PartialBucketError(top);
    refs.sort((a, b) => byId({ id: a[0] }, { id: b[0] }));
    if (refs.length === 0) entries.delete(top);
    else entries.set(top, await topEntry(top, refs, { parent: base, keys, maxRefs }, sink));
  }
  const buckets = [...entries.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return finish(buckets, sink, base);
}

/** Parses a stored manifest; throws when it is not `tree/1`. */
export function parseManifest(text: string): Manifest {
  const manifest = JSON.parse(text) as Manifest;
  if (manifest.v !== TREE_FORMAT || !Array.isArray(manifest.buckets))
    throw new Error(`unknown snapshot tree format ${String(manifest.v)}`);
  return manifest;
}
