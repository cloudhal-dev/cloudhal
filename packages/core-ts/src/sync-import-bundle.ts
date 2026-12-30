/**
 * A site bundle as an import reads it (RFC-0063 phase 3, #980). An `@2` row's tree is checked and
 * kept as its parts, the tree records it reaches; it is never written out as a list of refs.
 * Snapshots share most of their records, so each record is read, hashed and checked once, and the
 * memory and work of an import follow the distinct records, not the snapshots times their nodes. A
 * row without a tree (`@1`, or one the source could not build a tree for) keeps its `nodes` in its
 * body, and whoever needs them parses one row at a time.
 *
 * **What a record's check covers** is only what its text says: that it is what its hash names, in
 * id order, its refs and their bytes, and where its ids belong. Everything that depends on who
 * names it is asked of each snapshot again: the manifest's hash, each entry's key, count and bytes,
 * and the header's and the columns' totals. So a record found good for one snapshot says nothing
 * for the next one, and the first bad one stops the import.
 *
 * **The tree must be the one its nodes build** (`snapshot-tree.ts`): every id in its own bucket,
 * the buckets in order, split only over `BUCKET_MAX_REFS`. The import may then store it bucket by
 * bucket (`sync-import-trees.ts`). A ref's `bytes` are checked there, against the body.
 *
 * The bundle is untrusted; refusals name validated ids and hashes only. Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { canonicalJson, sha256Hex } from "./hash.ts";
import {
  BUCKET_MAX_REFS,
  idKey,
  isLeaf,
  type Manifest,
  type TreeEntry,
  type TreeRef,
  toNodeRef,
} from "./snapshot-tree.ts";
import {
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SiteBundleV1,
  type SnapshotRow,
  type SnapshotTreeRow,
} from "./sync-bundle.ts";
import {
  assertRecordsHashed,
  bundleRecords,
  freshLeafRefs,
  inlineNodes,
  manifestOf,
  type ParsedRecords,
  type RecordSource,
  treeFromRecords,
  treeRecordHashes,
} from "./sync-bundle-trees.ts";

/** A tree record of the bundle, one object however many snapshots reach it. */
export interface TreePart {
  readonly hash: string;
  readonly text: string;
  /** What the keys (`idKey`) of all its ids begin with: its own key is the first 2 or all 4. */
  readonly prefix: string;
  /** The sum of its refs' bytes. */
  readonly bytes: number;
  /** Its refs in id order; of a split bucket, those of all its leaves. */
  readonly refs: readonly TreeRef[];
  /** The leaves of a split bucket, in key order. */
  readonly leaves?: readonly TreePart[];
}

/** A snapshot row; with `parts` (its tree's top level), `body` is the v1 snapshot without `nodes`. */
export interface ImportRow extends SnapshotRow {
  readonly parts?: readonly TreePart[];
}

/** A bundle of either format, its rows read (see the module doc). */
export interface ImportBundle extends SiteBundleV1 {
  snapshots: ImportRow[];
}

/** A tree's entry for a top-level part. */
export const topEntry = (p: TreePart): TreeEntry => [
  p.prefix.slice(0, 2),
  p.hash,
  p.refs.length,
  p.bytes,
  p.leaves ? 2 : 1,
];

/** A sub-manifest's entry for one of its leaves. */
export const leafEntry = (p: TreePart): TreeEntry => [p.prefix, p.hash, p.refs.length, p.bytes, 1];

/** Refs of several buckets in id order (within one bucket they are). */
export function inIdOrder(lists: readonly (readonly TreeRef[])[]): readonly TreeRef[] {
  if (lists.length === 1) return lists[0] as readonly TreeRef[];
  return lists.flat().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `what` is the snapshot or the record to name. */
export const oddTree = (what: string) =>
  new Error(`${what}: its tree is not the one its nodes build`);

export const isAscending = (keys: readonly string[]): boolean =>
  keys.every((key, i) => i === 0 || (keys[i - 1] as string) < key);

export function commonPrefix(a: string, b: string): string {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return a.slice(0, n);
}

/** Throws unless `given` are the `entries` of the records they name, in key order. */
export function assertEntries(
  what: string,
  given: readonly TreeEntry[],
  entries: readonly TreeEntry[],
) {
  for (const [i, e] of entries.entries()) {
    const g = given[i] as TreeEntry;
    if (g[2] !== e[2] || g[3] !== e[3])
      throw new Error(`${what}: its tree counts other refs or bytes than its records hold`);
    if (g[0] !== e[0] || g[4] !== e[4]) throw oddTree(what);
  }
  if (!isAscending(given.map((g) => g[0]))) throw oddTree(what);
}

/** What the refs of one leaf say of it; `keys` holds the `idKey` of every node id seen. */
export async function readLeaf(
  what: string,
  refs: readonly TreeRef[],
  keys: Map<string, string>,
): Promise<Pick<TreePart, "prefix" | "bytes" | "refs">> {
  if (refs.length === 0 || refs.length > BUCKET_MAX_REFS) throw oddTree(what);
  if (!isAscending(refs.map((r) => r[0]))) throw oddTree(what);
  let prefix: string | undefined;
  let bytes = 0;
  for (const ref of refs) {
    const key = keys.get(ref[0]) ?? (await idKey(ref[0]));
    keys.set(ref[0], key);
    prefix = prefix === undefined ? key : commonPrefix(prefix, key);
    bytes += ref[4];
  }
  return { prefix: prefix as string, bytes, refs };
}

/** Reads the `@2` rows of one bundle, each record once. */
class TreeRows {
  readonly #source: RecordSource;
  readonly #parsed: ParsedRecords = new Map();
  readonly #hashed = new Set<string>();
  readonly #parts = new Map<string, TreePart>();
  /** `idKey` of every node id seen. */
  readonly #keys = new Map<string, string>();

  constructor(source: RecordSource) {
    this.#source = source;
  }

  async read(row: SnapshotTreeRow): Promise<ImportRow> {
    const base = {
      id: row.id,
      site_id: row.site_id,
      parent_id: row.parent_id,
      site_rev: row.site_rev,
      created_at: row.created_at,
    };
    if (row.tree === null && row.root === null) return { ...base, body: row.body };
    if (typeof row.tree !== "string" || typeof row.root !== "string")
      throw new Error(`snapshot ${row.id}: tree and root must both be given or both be null`);
    if ((await sha256Hex(row.tree)) !== row.root)
      throw new Error(`snapshot ${row.id}: its tree does not match its root`);
    let header: unknown;
    try {
      header = JSON.parse(row.body);
    } catch {
      throw new Error(`snapshot ${row.id}: body is not JSON`);
    }
    const refs = isObject(header) ? header.refs : undefined;
    if (
      !isObject(header) ||
      header.schemaVersion !== 2 ||
      !isObject(refs) ||
      refs.root !== row.root
    )
      throw new Error(`snapshot ${row.id}: body is not the v2 header of its tree`);
    const manifest = manifestOf(row.tree, `snapshot ${row.id}: tree`);
    const tree = treeFromRecords(manifest, this.#source, this.#parsed);
    await assertRecordsHashed(this.#source, treeRecordHashes(tree), this.#hashed);
    const count = [...tree.leaves.values()].reduce((n, leaf) => n + leaf.length, 0);
    if (refs.count !== count)
      throw new Error(`snapshot ${row.id}: its header counts other refs than its tree holds`);
    const parts = await this.#partsOf(row.id, manifest);
    const bytes = parts.reduce((n, p) => n + p.bytes, 0);
    if (refs.bytes !== bytes)
      throw new Error(`snapshot ${row.id}: its header counts other bytes than its tree holds`);
    if (row.node_count !== count || row.body_bytes !== bytes)
      throw new Error(
        `snapshot ${row.id}: its columns count other refs or bytes than its tree holds`,
      );
    const { refs: _, nodes: __, ...rest } = header;
    return { ...base, body: canonicalJson({ ...rest, schemaVersion: 1 }), parts };
  }

  async #partsOf(id: string, manifest: Manifest): Promise<TreePart[]> {
    const parts: TreePart[] = [];
    for (const e of manifest.buckets) parts.push(await this.#part(id, e[1]));
    assertEntries(`snapshot ${id}`, manifest.buckets, parts.map(topEntry));
    return parts;
  }

  /** The record `hash`, which `treeFromRecords` has parsed; `id` is the snapshot to name. */
  async #part(id: string, hash: string): Promise<TreePart> {
    const known = this.#parts.get(hash);
    if (known) return known;
    const record = this.#parsed.get(hash);
    const text = this.#source(hash);
    if (!record || text === undefined) throw new Error(`snapshot tree record ${hash} is missing`);
    const read = isLeaf(record)
      ? await readLeaf(`snapshot ${id}`, record.refs, this.#keys)
      : await this.#split(id, record.buckets);
    const part: TreePart = { hash, text, ...read };
    this.#parts.set(hash, part);
    return part;
  }

  async #split(id: string, buckets: readonly TreeEntry[]) {
    const leaves: TreePart[] = [];
    for (const e of buckets) leaves.push(await this.#part(id, e[1]));
    assertEntries(`snapshot ${id}`, buckets, leaves.map(leafEntry));
    const refs = inIdOrder(leaves.map((l) => l.refs));
    const prefix = leaves.map((l) => l.prefix).reduce(commonPrefix, leaves[0]?.prefix ?? "");
    if (refs.length <= BUCKET_MAX_REFS) throw oddTree(`snapshot ${id}`);
    return { prefix, bytes: leaves.reduce((n, l) => n + l.bytes, 0), refs, leaves };
  }
}

/** `bundle` as an import reads it; an unknown format is refused later (`checkBundle`). */
export async function readImportBundle(bundle: SiteBundle): Promise<ImportBundle> {
  if (bundle.format !== SITE_BUNDLE_FORMAT_V2) return bundle as SiteBundleV1;
  if (!isObject(bundle.buckets)) throw new Error("bundle buckets must be an object");
  if (!Array.isArray(bundle.snapshots)) throw new Error("bundle snapshots must be a list");
  const rows = new TreeRows(bundleRecords(bundle.buckets));
  const snapshots: ImportRow[] = [];
  for (const row of bundle.snapshots) {
    if (!isObject(row)) throw new Error("bundle snapshot rows must be objects");
    snapshots.push(await rows.read(row));
  }
  const { buckets: _, format: __, snapshots: ___, ...rest } = bundle;
  return { format: SITE_BUNDLE_FORMAT, ...rest, snapshots };
}

/**
 * The refs of `row` in the records not in `seen`, which then holds them (a row without a tree: all
 * its refs), in id order.
 */
export function freshRowRefs(row: ImportRow, seen: Set<string>): NodeRef[] {
  if (!row.parts) return inlineNodes(row);
  return freshLeafRefs(
    row.parts.flatMap((p) => p.leaves ?? p),
    seen,
  ).map(toNodeRef);
}

/** A node body as the bundle's snapshots name it. */
export interface NamedBody {
  /** The first snapshot that names it. */
  readonly snapshot: string;
  /**
   * The first ref to it and, when there is one, the first that says another id, kind or rev. A body
   * is one node, so with both here at least one of them is wrong, and no third one is needed.
   */
  readonly refs: readonly NodeRef[];
}

const sameNode = (a: NodeRef, b: NodeRef) => a.id === b.id && a.kind === b.kind && a.rev === b.rev;

/** Every node body `rows` name, by hash, in the order they first name them. */
export function namedBodies(rows: Iterable<ImportRow>): Map<string, NamedBody> {
  const out = new Map<string, { snapshot: string; refs: NodeRef[] }>();
  const seen = new Set<string>();
  for (const row of rows)
    for (const ref of freshRowRefs(row, seen)) {
      const named = out.get(ref.hash);
      if (!named) out.set(ref.hash, { snapshot: row.id, refs: [ref] });
      else if (named.refs.length === 1 && !sameNode(named.refs[0] as NodeRef, ref))
        named.refs.push(ref);
    }
  return out;
}
