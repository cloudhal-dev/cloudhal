/**
 * A `cloudhal.site-bundle@2` written out as `@1` (RFC-0059 §5.3, #690): each tree row becomes the
 * v1 snapshot it names, `nodes` in id order as stored rows list them. For tools that read `@1`
 * only: every snapshot's refs are in memory at once, so an import reads the records instead
 * (`sync-import-bundle.ts`, whose checks this one shares; RFC-0063 phase 3). Worker-safe.
 */
import { canonicalJson } from "./hash.ts";
import { toNodeRef } from "./snapshot-tree.ts";
import {
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SiteBundleV1,
  type SnapshotRow,
} from "./sync-bundle.ts";
import { type ImportRow, inIdOrder, readImportBundle } from "./sync-import-bundle.ts";

function rowAsV1({ parts, ...row }: ImportRow): SnapshotRow {
  if (!parts) return row;
  const nodes = inIdOrder(parts.map((p) => p.refs)).map(toNodeRef);
  return { ...row, body: canonicalJson({ ...JSON.parse(row.body), nodes }) };
}

/** `bundle` as `@1`; an `@1` (or unknown) bundle as it is. */
export async function bundleAsV1(bundle: SiteBundle): Promise<SiteBundleV1> {
  if (bundle.format !== SITE_BUNDLE_FORMAT_V2) return bundle as SiteBundleV1;
  const read = await readImportBundle(bundle);
  return { ...read, snapshots: read.snapshots.map(rowAsV1) };
}
