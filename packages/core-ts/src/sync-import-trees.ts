/**
 * The snapshot rows an import adds, each with its tree (RFC-0059 §1.3, §5.3; #690), so no backfill
 * is left to do after it. The stored body is the header only (#685): the tree holds the refs.
 *
 * - A row that came with a tree keeps it: the checks have shown that it is the one its nodes build
 *   (`sync-import-bundle.ts`). Each record is written again from its refs, once, with the sizes the
 *   bodies have here. So a record the target stores is always one it computed, and a source that
 *   counted a body's bytes differently (one stored before bodies were canonical) gets the tree this
 *   store would build.
 * - A row without one is migrated with `snapshotV1ToV2`, oldest first, on the tree of the row
 *   without one before it, so buckets are shared and written once.
 *
 * A body's size is the UTF-8 length of its text in the bundle, else the target's stored body's
 * (one `head` per distinct hash, only for bodies a bundle left out because the target holds them).
 * The statements: every record the added trees reach (chunked by `bucketStatements`, a few per
 * site), then one insert per row. A failure between them leaves records nothing points at yet,
 * which the sweep collects, as on any writer. Worker-safe.
 */
import type { SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { SnapshotSquashedError } from "./errors.ts";
import { gcImportFront } from "./gc/import-hold.ts";
import { canonicalJson, sha256Hex } from "./hash.ts";
import { headNodeBody } from "./node-bodies.ts";
import { snapshotV1ToV2 } from "./snapshot-migrate.ts";
import {
  type BucketWrite,
  type BuiltTree,
  type LoadedTree,
  type Manifest,
  TREE_FORMAT,
  type TreeRecord,
  type TreeRef,
  utf8Bytes,
} from "./snapshot-tree.ts";
import {
  bucketStatements,
  snapshotBody,
  TREE_COLUMNS,
  type TreeColumns,
  treeParams,
} from "./snapshot-tree-sql.ts";
import { squashedInto } from "./squash/pointer.ts";
import type { SiteBundleV1, SnapshotRow, StoragePair } from "./sync-bundle.ts";
import { treeRecordHashes } from "./sync-bundle-trees.ts";
import {
  type ImportBundle,
  inIdOrder,
  leafEntry,
  type NamedBody,
  namedBodies,
  type TreePart,
  topEntry,
} from "./sync-import-bundle.ts";

/** A snapshot's fields without its refs. */
export type SnapshotHeader = Omit<SnapshotV1, "nodes">;

/** A top-level bucket of a written tree; one object for every snapshot that has it. */
export type TopBucket = Pick<TreePart, "prefix" | "hash" | "refs">;

/** A snapshot an import writes, as its history needs it (`sync-history.ts`). */
export interface WrittenSnapshot {
  readonly header: SnapshotHeader;
  readonly buckets: readonly TopBucket[];
}

/** Each body's size. */
async function bodySizes(
  to: StoragePair,
  bundle: SiteBundleV1,
  named: ReadonlyMap<string, NamedBody>,
): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const [hash, { snapshot }] of named) {
    const text = Object.hasOwn(bundle.blobs, hash) ? bundle.blobs[hash] : undefined;
    const size =
      text !== undefined
        ? utf8Bytes(text)
        : (await headNodeBody(to.blobs, bundle.siteId, hash))?.size;
    if (size === undefined)
      throw new Error(`snapshot ${snapshot} references a missing blob ${hash}`);
    sizes.set(hash, size);
  }
  return sizes;
}

export function insertRow(
  row: SnapshotRow,
  header: SnapshotHeader,
  tree: TreeColumns,
): SqlStatement {
  return {
    sql: `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      row.id,
      row.site_id,
      row.parent_id,
      row.site_rev,
      snapshotBody(header, tree),
      row.created_at,
      ...treeParams(tree),
    ],
  };
}

/** The target's folded row `row.id` with its nodes again, and marked live so it stays that way. */
export function restoreRow(
  row: SnapshotRow,
  header: SnapshotHeader,
  tree: TreeColumns,
): SqlStatement {
  return {
    sql: "UPDATE snapshots SET body = ?, root = ?, tree = ?, node_count = ?, body_bytes = ?, published = 1 WHERE id = ? AND site_id = ? AND squashed_into IS NOT NULL",
    params: [snapshotBody(header, tree), ...treeParams(tree), row.id, row.site_id],
  };
}

/**
 * RFC-0059 §4.4 (#677): the snapshot a written site node will point production at, when the target
 * folded it: the bundle's copy brings its nodes back. A target may well have folded a snapshot the
 * source later published. Refused when the bundle does not carry it. Any other folded snapshot
 * stays folded, as every snapshot the target has stays as it is.
 */
export async function foldedPointer(
  to: StoragePair,
  bundle: ImportBundle,
  published: string | undefined,
): Promise<string | undefined> {
  const into = published ? await squashedInto(to.sql, published) : undefined;
  if (!published || into === undefined) return undefined;
  if (!bundle.snapshots.some((s) => s.id === published))
    throw new SnapshotSquashedError(published, into);
  return published;
}

/** The trees of one import's snapshots, and the records they reach, each written once. */
export class ImportTrees {
  readonly #sizes: ReadonlyMap<string, number>;
  /** The bundle's records as this store writes them, by the bundle's hash. */
  readonly #sized = new Map<string, TreePart>();
  /** The top-level buckets of the trees built here. */
  readonly #built = new Map<string, TopBucket>();
  readonly #texts = new Map<string, BucketWrite>();
  /** The last tree built from a row's `nodes`. */
  #parent: LoadedTree | undefined;
  /** The records the trees reach. */
  readonly #reached = new Set<string>();

  constructor(sizes: ReadonlyMap<string, number>) {
    this.#sizes = sizes;
  }

  writes(): BucketWrite[] {
    return [...this.#reached].map((hash) => {
      const w = this.#texts.get(hash);
      if (!w) throw new Error(`snapshot tree record ${hash} was not built`);
      return w;
    });
  }

  /** The tree a row came with. */
  async take(given: readonly TreePart[]): Promise<TreeColumns & Pick<WrittenSnapshot, "buckets">> {
    const parts: TreePart[] = [];
    for (const p of given) parts.push(await this.#withSizes(p));
    for (const p of parts) if (p.leaves) this.#reached.add(p.hash);
    for (const p of parts) for (const leaf of p.leaves ?? [p]) this.#reached.add(leaf.hash);
    const manifest: Manifest = { v: TREE_FORMAT, buckets: parts.map(topEntry) };
    const tree = canonicalJson(manifest);
    return {
      root: await sha256Hex(tree),
      tree,
      nodeCount: parts.reduce((n, p) => n + p.refs.length, 0),
      bodyBytes: parts.reduce((n, p) => n + p.bytes, 0),
      buckets: parts,
    };
  }

  /** The tree of a row that came with its `nodes`. */
  async build(snapshot: SnapshotV1): Promise<BuiltTree & Pick<WrittenSnapshot, "buckets">> {
    const { tree } = await snapshotV1ToV2(snapshot, this.#sizes, this.#parent);
    // A record the parent's tree holds was built with it, or with one before it.
    for (const w of tree.writes) this.#texts.set(w.hash, w);
    for (const hash of treeRecordHashes(tree.loaded)) this.#reached.add(hash);
    this.#parent = tree.loaded;
    return { ...tree, buckets: this.#bucketsOf(tree.loaded) };
  }

  #bucketsOf({ manifest, leaves }: LoadedTree): TopBucket[] {
    return manifest.buckets.map(([prefix, hash]) => {
      const known = this.#built.get(hash);
      if (known) return known;
      const refs = inIdOrder([...leaves].flatMap(([k, r]) => (k.startsWith(prefix) ? [r] : [])));
      const bucket = { prefix, hash, refs };
      this.#built.set(hash, bucket);
      return bucket;
    });
  }

  /** `part` with the sizes its bodies have here: itself, unless one differs. */
  async #withSizes(part: TreePart): Promise<TreePart> {
    const known = this.#sized.get(part.hash);
    if (known) return known;
    const sized = part.leaves ? await this.#split(part, part.leaves) : await this.#leaf(part);
    this.#sized.set(part.hash, sized);
    return sized;
  }

  async #leaf(part: TreePart): Promise<TreePart> {
    const size = (r: TreeRef) => this.#sizes.get(r[3]) as number;
    const refs = part.refs.every((r) => size(r) === r[4])
      ? part.refs
      : part.refs.map((r): TreeRef => [r[0], r[1], r[2], r[3], size(r)]);
    return this.#record({ ...part, refs }, { v: 1, refs });
  }

  async #split(part: TreePart, given: readonly TreePart[]): Promise<TreePart> {
    const leaves: TreePart[] = [];
    for (const l of given) leaves.push(await this.#withSizes(l));
    const refs = inIdOrder(leaves.map((l) => l.refs));
    return this.#record({ ...part, refs, leaves }, { v: 1, buckets: leaves.map(leafEntry) });
  }

  async #record(part: TreePart, record: TreeRecord): Promise<TreePart> {
    const text = canonicalJson(record);
    const hash = text === part.text ? part.hash : await sha256Hex(text);
    const bytes = part.refs.reduce((n, r) => n + r[4], 0);
    this.#texts.set(hash, { hash, body: text, refs: part.refs.length, bytes });
    return { ...part, hash, text, bytes };
  }
}

export interface SnapshotWrites {
  readonly statements: SqlStatement[];
  /** The snapshots written, by id. */
  readonly written: ReadonlyMap<string, WrittenSnapshot>;
}

/**
 * The statements that add the snapshots in `added` (ids of `bundle`'s rows the target lacks) and
 * bring back `restored` (`foldedPointer`): the tree records first, then the rows. The bundle's
 * checks have passed: every row is a valid snapshot and every ref is backed by a blob.
 */
export async function importSnapshotStatements(
  to: StoragePair,
  bundle: ImportBundle,
  added: ReadonlySet<string>,
  restored?: string,
): Promise<SnapshotWrites> {
  const rows = bundle.snapshots.filter((s) => added.has(s.id) || s.id === restored);
  const written = new Map<string, WrittenSnapshot>();
  if (rows.length === 0) return { statements: [], written };
  const sizes = await bodySizes(to, bundle, namedBodies(rows));
  const trees = new ImportTrees(sizes);
  const inserts: SqlStatement[] = [];
  for (const row of rows) {
    const { nodes, ...header } = JSON.parse(row.body) as SnapshotV1;
    const tree = await (row.parts ? trees.take(row.parts) : trees.build({ ...header, nodes }));
    const write = row.id === restored ? restoreRow : insertRow;
    inserts.push(write(row, header, tree));
    written.set(row.id, { header, buckets: tree.buckets });
  }
  const statements = [
    // RFC-0059 3a-C: first, before any snapshot write: the guard and the site's import hold
    ...gcImportFront(bundle.siteId, sizes.keys()),
    ...bucketStatements(bundle.siteId, { writes: trees.writes() }, new Date().toISOString()),
    ...inserts,
  ];
  return { statements, written };
}
