/**
 * The tree records of a `cloudhal.site-bundle@2` (RFC-0059 §5.3, #690), read in memory: a row's
 * manifest and the bucket records it reaches, by hash. Shared by `exportSite` (records read from
 * `snapshot_buckets`), the import (records from the bundle, untrusted) and the CLI's archive
 * reader. Pure and Worker-safe; `assertRecordsHashed` is the only async part (SHA-256).
 *
 * Every refusal names our own words and validated hex hashes, never record text or a
 * `JSON.parse` message, which can quote untrusted input.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { sha256Hex } from "./hash.ts";
import {
  byId,
  isLeaf,
  type LoadedTree,
  type Manifest,
  TREE_FORMAT,
  type TreeEntry,
  type TreeRecord,
  type TreeRef,
  toNodeRef,
  treeRefs,
} from "./snapshot-tree.ts";
import type { SnapshotRow, SnapshotTreeRow } from "./sync-bundle.ts";

/** A record's text by hash; undefined when it is not at hand. */
export type RecordSource = (hash: string) => string | undefined;

const HASH = /^[0-9a-f]{64}$/;
/** A leaf key (2 hex characters) or a split leaf's (4). */
const KEY = /^[0-9a-f]{2}(?:[0-9a-f]{2})?$/;

/** The records of a bundle's `buckets` object, as a source. */
export function bundleRecords(buckets: Readonly<Record<string, unknown>>): RecordSource {
  return (hash) => {
    if (!Object.hasOwn(buckets, hash)) return undefined;
    const text = buckets[hash];
    return typeof text === "string" ? text : undefined;
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function isEntry(e: unknown): e is TreeEntry {
  return (
    Array.isArray(e) &&
    e.length === 5 &&
    typeof e[0] === "string" &&
    KEY.test(e[0]) &&
    typeof e[1] === "string" &&
    HASH.test(e[1]) &&
    isCount(e[2]) &&
    isCount(e[3]) &&
    (e[4] === 1 || e[4] === 2)
  );
}

function isRef(r: unknown): r is TreeRef {
  return (
    Array.isArray(r) &&
    r.length === 5 &&
    typeof r[0] === "string" &&
    typeof r[1] === "string" &&
    isCount(r[2]) &&
    typeof r[3] === "string" &&
    isCount(r[4])
  );
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} is not JSON`);
  }
}

/** A manifest's text, its shape checked (the store's `parseManifest` checks only its version). */
export function manifestOf(text: string, what = "snapshot tree"): Manifest {
  const m = parseJson(text, what);
  if (!isObject(m) || m.v !== TREE_FORMAT || !Array.isArray(m.buckets) || !m.buckets.every(isEntry))
    throw new Error(`${what} is not a ${TREE_FORMAT} manifest`);
  return m as unknown as Manifest;
}

/** The record `hash` names in `source`, its shape checked. */
export function recordOf(source: RecordSource, hash: string): TreeRecord {
  const text = source(hash);
  if (text === undefined) throw new Error(`snapshot tree record ${hash} is missing`);
  const r = parseJson(text, `snapshot tree record ${hash}`);
  const ok =
    isObject(r) &&
    r.v === 1 &&
    (Array.isArray(r.refs)
      ? r.refs.every(isRef)
      : Array.isArray(r.buckets) && r.buckets.every(isEntry));
  if (!ok) throw new Error(`snapshot tree record ${hash} is not a bucket or a sub-manifest`);
  return r as unknown as TreeRecord;
}

/** Records parsed and checked once, by hash, for a caller that reads many trees sharing them. */
export type ParsedRecords = Map<string, TreeRecord>;

function parsedRecord(source: RecordSource, hash: string, parsed?: ParsedRecords): TreeRecord {
  const known = parsed?.get(hash);
  if (known) return known;
  const record = recordOf(source, hash);
  parsed?.set(hash, record);
  return record;
}

/**
 * The tree `manifest` names, its leaves read from `source`; throws on a missing or odd record.
 * With `parsed`, trees share the refs of the records they share.
 */
export function treeFromRecords(
  manifest: Manifest,
  source: RecordSource,
  parsed?: ParsedRecords,
): LoadedTree {
  const leaves = new Map<string, readonly TreeRef[]>();
  const leafHashes = new Map<string, string>();
  const addLeaf = (e: TreeEntry) => {
    const record = parsedRecord(source, e[1], parsed);
    if (!isLeaf(record)) throw new Error(`snapshot tree record ${e[1]} is not a bucket`);
    leaves.set(e[0], record.refs);
    leafHashes.set(e[0], e[1]);
  };
  for (const e of manifest.buckets) {
    if (e[4] === 1) {
      addLeaf(e);
      continue;
    }
    const sub = parsedRecord(source, e[1], parsed);
    if (isLeaf(sub)) throw new Error(`snapshot tree record ${e[1]} is not a sub-manifest`);
    for (const child of sub.buckets) {
      if (child[4] !== 1) throw new Error(`snapshot tree record ${e[1]} nests too deep`);
      addLeaf(child);
    }
  }
  return { manifest, leaves, leafHashes };
}

/** Every record a tree reaches: its sub-manifests and its leaves. */
export function treeRecordHashes(tree: LoadedTree): string[] {
  return [
    ...tree.manifest.buckets.filter((e) => e[4] === 2).map((e) => e[1]),
    ...tree.leafHashes.values(),
  ];
}

/** A tree's leaves, each with its record's hash. */
const leavesOf = (tree: LoadedTree) =>
  [...tree.leaves].map(([key, refs]) => ({ hash: tree.leafHashes.get(key) as string, refs }));

/**
 * The refs of the `leaves` whose record is not in `seen`, in id order; `seen` then holds them.
 * Snapshots share most of their records, so walking a history this way takes time near its distinct
 * records.
 */
export function freshLeafRefs(
  leaves: readonly { readonly hash: string; readonly refs: readonly TreeRef[] }[],
  seen: Set<string>,
): TreeRef[] {
  const fresh = leaves.filter((l) => !seen.has(l.hash));
  for (const l of fresh) seen.add(l.hash);
  return fresh.flatMap((l) => l.refs).sort((a, b) => byId({ id: a[0] }, { id: b[0] }));
}

/** `freshLeafRefs` of a loaded tree. */
export const freshTreeRefs = (tree: LoadedTree, seen: Set<string>): NodeRef[] =>
  freshLeafRefs(leavesOf(tree), seen).map(toNodeRef);

/** The hashes of a manifest's top level and, where `source` has them, of its sub-manifests. */
export function manifestRecordHashes(manifest: Manifest, source?: RecordSource): string[] {
  const out: string[] = [];
  for (const e of manifest.buckets) {
    out.push(e[1]);
    if (e[4] !== 2 || !source || source(e[1]) === undefined) continue;
    const sub = recordOf(source, e[1]);
    if (!isLeaf(sub)) out.push(...sub.buckets.map((c) => c[1]));
  }
  return out;
}

/** The inline `nodes` of a v1 snapshot body; throws when it has none. */
export function inlineNodes(row: Pick<SnapshotRow, "id" | "body">): NodeRef[] {
  const body = parseJson(row.body, `snapshot ${row.id}: body`);
  const nodes = isObject(body) ? body.nodes : undefined;
  if (!Array.isArray(nodes)) throw new Error(`snapshot ${row.id} has no node list`);
  return nodes as NodeRef[];
}

/** A bundle row's node refs: from its tree when it has one, else from its inline `nodes`. */
export function bundleRowRefs(row: SnapshotRow | SnapshotTreeRow, source: RecordSource): NodeRef[] {
  const tree = (row as Partial<SnapshotTreeRow>).tree;
  if (typeof tree !== "string") return inlineNodes(row);
  return treeRefs(treeFromRecords(manifestOf(tree, `snapshot ${row.id}: tree`), source)).map(
    toNodeRef,
  );
}

/**
 * Reads a bundle's rows one after another, each record once: a row's node refs in the records that
 * no row read before it reached (a row without a tree: all of them), in id order. Throws, as
 * `bundleRowRefs`, for a row that does not read.
 */
export function freshRowReader(
  source: RecordSource,
): (row: SnapshotRow | SnapshotTreeRow) => NodeRef[] {
  const seen = new Set<string>();
  const parsed: ParsedRecords = new Map();
  return (row) => {
    const tree = (row as Partial<SnapshotTreeRow>).tree;
    if (typeof tree !== "string") return inlineNodes(row);
    const manifest = manifestOf(tree, `snapshot ${row.id}: tree`);
    return freshTreeRefs(treeFromRecords(manifest, source, parsed), seen);
  };
}

/** Throws unless each record of `hashes` is the text its hash names; `checked` skips repeats. */
export async function assertRecordsHashed(
  source: RecordSource,
  hashes: Iterable<string>,
  checked: Set<string>,
): Promise<void> {
  for (const hash of hashes) {
    if (checked.has(hash)) continue;
    const text = source(hash);
    if (text === undefined || (await sha256Hex(text)) !== hash)
      throw new Error(`snapshot tree record ${hash} does not match its content`);
    checked.add(hash);
  }
}
