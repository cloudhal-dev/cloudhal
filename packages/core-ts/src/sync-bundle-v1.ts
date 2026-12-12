/**
 * A `cloudhal.site-bundle@2` read back as `@1` (RFC-0059 §5.3, #690), the first step of every
 * import: each tree row's v2 header becomes the v1 snapshot it names, `nodes` materialised from its
 * tree in id order (as stored rows list them), so every check of `planImport` reads one shape.
 * Rows stored until #685 keep `nodes` in their body (expand/contract), and the import builds each
 * added row's tree again from those refs (`sync-import-trees.ts`), so a record the target stores is
 * always one it computed.
 *
 * The bundle is untrusted: a manifest must hash to its row's `root`, the header must name that
 * root and count, and every record it reaches must be the text its hash names. Worker-safe.
 */
import { canonicalJson, sha256Hex } from "./hash.ts";
import { toNodeRef, treeRefs } from "./snapshot-tree.ts";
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
  manifestOf,
  type RecordSource,
  treeFromRecords,
  treeRecordHashes,
} from "./sync-bundle-trees.ts";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One `@2` row as the v1 row it names. */
async function rowAsV1(
  row: SnapshotTreeRow,
  source: RecordSource,
  checked: Set<string>,
): Promise<SnapshotRow> {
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
  if (!isObject(header) || header.schemaVersion !== 2 || !isObject(refs) || refs.root !== row.root)
    throw new Error(`snapshot ${row.id}: body is not the v2 header of its tree`);
  const tree = treeFromRecords(manifestOf(row.tree, `snapshot ${row.id}: tree`), source);
  await assertRecordsHashed(source, treeRecordHashes(tree), checked);
  const nodes = treeRefs(tree).map(toNodeRef);
  if (refs.count !== nodes.length)
    throw new Error(`snapshot ${row.id}: its header counts other refs than its tree holds`);
  const { refs: _, ...rest } = header;
  return { ...base, body: canonicalJson({ ...rest, schemaVersion: 1, nodes }) };
}

/** `bundle` as `@1`; an `@1` (or unknown, refused later by `checkBundle`) bundle as it is. */
export async function bundleAsV1(bundle: SiteBundle): Promise<SiteBundleV1> {
  if (bundle.format !== SITE_BUNDLE_FORMAT_V2) return bundle as SiteBundleV1;
  if (!isObject(bundle.buckets)) throw new Error("bundle buckets must be an object");
  if (!Array.isArray(bundle.snapshots)) throw new Error("bundle snapshots must be a list");
  const source = bundleRecords(bundle.buckets);
  const checked = new Set<string>();
  const snapshots: SnapshotRow[] = [];
  for (const row of bundle.snapshots) {
    if (!isObject(row)) throw new Error("bundle snapshot rows must be objects");
    snapshots.push(await rowAsV1(row, source, checked));
  }
  const { buckets: _, format: __, snapshots: ___, ...rest } = bundle;
  return { format: SITE_BUNDLE_FORMAT, ...rest, snapshots };
}
