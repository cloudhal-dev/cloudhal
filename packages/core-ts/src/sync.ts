/**
 * Copies one site — project row, nodes, snapshots and the blobs they reference — from one storage
 * pair to another. This is what `cloudhal push` (local → Cloudflare) and `cloudhal pull`
 * (Cloudflare → local) are built on, and `cloudhal import` applies an archive's bundle with it; it
 * only uses the `SqlDriver`/`BlobStore` interfaces, so any combination of SQLite, D1 and fs/R2
 * works.
 *
 * Safety: the target is the source of truth once a site is deployed (agents edit it there). The
 * copy therefore refuses to overwrite a target whose nodes differ from the source unless
 * `mode: "replace"` is given. Snapshots are immutable and only ever added. Every check runs before
 * the first write (`sync-plan.ts`), so a refused bundle leaves the target as it was.
 *
 * The bundle format lives in `sync-bundle.ts`, its checks in `sync-checks.ts`, the plan of an
 * import in `sync-plan.ts` (its media ledger in `sync-ledger.ts`), and `restoreBundle` (a
 * snapshot's nodes as a bundle, for `cloudhal import --revert`) in `sync-restore.ts`; this module
 * re-exports the public parts. RFC-0059 §5.3 (#690): `@2` bundles are written by
 * `sync-export-trees.ts`, read back as `@1` by `sync-bundle-v1.ts`, and every added snapshot gets
 * its tree on import (`sync-import-trees.ts`); `sync-bundle-trees.ts` reads a bundle's records.
 */

import type { Asset } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { mediaBlobKey } from "./assets.ts";
import { GcInProgressError, gcConflict, InvariantError } from "./errors.ts";
import { recheckHeldBodies } from "./gc/import-recheck.ts";
import { rebuildListValues } from "./list-values/backfill.ts";
import { headNodeBody, nodeBodyKey, readNodeBody } from "./node-bodies.ts";
import {
  type BundleMedia,
  type CopySiteOptions,
  type CopySiteResult,
  isSiteBundleFormat,
  type NodeRow,
  type ProjectRow,
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SiteBundleFormat,
  type SiteBundleV1,
  type SiteBundleV2,
  type SnapshotRow,
  type SnapshotTreeRow,
  type StoragePair,
} from "./sync-bundle.ts";
import {
  bundleV1Row,
  freshRefs,
  readSnapshotRows,
  type StoredTrees,
  storedTrees,
  treeSnapshotRows,
} from "./sync-export-trees.ts";
import { NODE_COLUMNS, runNodeBatch } from "./sync-nodes.ts";
import { prepareImport } from "./sync-plan.ts";
import { blobMedia, siteTakedowns } from "./sync-restore.ts";

export * from "./sync-bundle.ts";
export {
  bundleRecords,
  bundleRowRefs,
  manifestOf,
  type RecordSource,
  treeFromRecords,
  treeRecordHashes,
} from "./sync-bundle-trees.ts";
export { bundleAsV1 } from "./sync-bundle-v1.ts";
export { MAX_IMPORT_NODES, type NodeState, SiteChangedError } from "./sync-nodes.ts";
export { type ImportPlan, type ImportPlanOptions, planImport } from "./sync-plan.ts";
export { restoreBundle } from "./sync-restore.ts";

/** The list-value rebuild an import runs after its batch; the admin job does the rest. */
const IMPORT_LIST_BUDGET = { entries: 5000, ms: 15_000 };

/** Splits statements into batches that respect D1's per-batch limit. */
async function runBatches(sql: SqlDriver, statements: SqlStatement[], size = 500): Promise<void> {
  for (let i = 0; i < statements.length; i += size) await sql.batch(statements.slice(i, i + size));
}

export interface ExportSiteOptions {
  /** Bodies the target already holds (`copySite`): left out of `blobs`. */
  skipBlobs?: (hash: string) => Promise<boolean>;
  /** The bundle format (default `@1`, what older importers read). */
  format?: SiteBundleFormat;
}

/** The node bodies the snapshots reference, by hash, minus the skipped ones. */
async function readBodies(
  from: StoragePair,
  siteId: string,
  history: { rows: readonly SnapshotTreeRow[]; stored: StoredTrees },
  skip: ExportSiteOptions["skipBlobs"],
): Promise<Record<string, string>> {
  const hashes = new Set<string>();
  for (const refs of freshRefs(history.rows, history.stored))
    for (const n of refs) hashes.add(n.hash);
  const blobs: Record<string, string> = {};
  const decoder = new TextDecoder();
  for (const hash of [...hashes].sort()) {
    if (skip && (await skip(hash))) continue;
    const data = await readNodeBody(from.blobs, siteId, hash);
    if (!data) throw new Error(`source blob nodes/${hash}.json is missing`);
    blobs[hash] = decoder.decode(data);
  }
  return blobs;
}

/**
 * The media of the blob assets in the current nodes and in every snapshot, minus taken-down
 * content. Where two versions of an asset name one content differently, the newest snapshot's
 * entry counts, so this reads from there back and keeps the first entry it meets.
 */
async function bundleMedia(
  from: StoragePair,
  siteId: string,
  history: { rows: readonly SnapshotTreeRow[]; stored: StoredTrees },
  site: {
    nodes: readonly NodeRow[];
    blobs: Readonly<Record<string, string>>;
    purged: ReadonlySet<string>;
  },
): Promise<BundleMedia[]> {
  // packages/cli/src/commands/archive-bundle.ts bundleMedia rebuilds this from an archive; keep
  // the two in step (export-cli.test.ts compares them). `restoreBundle` shares `blobMedia`.
  const media = new Map<string, BundleMedia>();
  const addAsset = (body: string) => {
    const m = blobMedia(JSON.parse(body) as Asset);
    if (m && !site.purged.has(m.sha256) && !media.has(m.sha256)) media.set(m.sha256, m);
  };
  const read = new Set<string>();
  for (const refs of freshRefs([...history.rows].reverse(), history.stored))
    for (const n of refs.reverse()) {
      if (n.kind !== "asset" || read.has(n.hash)) continue;
      read.add(n.hash);
      const text =
        site.blobs[n.hash] ??
        new TextDecoder().decode((await readNodeBody(from.blobs, siteId, n.hash)) ?? undefined);
      if (text) addAsset(text);
    }
  for (const n of [...site.nodes].reverse()) if (n.kind === "asset") addAsset(n.body);
  return [...media.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
}

/**
 * Reads everything needed to recreate `siteId` elsewhere, as `cloudhal.site-bundle@1` (each
 * snapshot with its `nodes`) or, with `format: "cloudhal.site-bundle@2"`, snapshot headers with
 * their trees and the tree records once (RFC-0059 §5.3, `sync-export-trees.ts`).
 */
export async function exportSite(
  from: StoragePair,
  siteId: string,
  options?: ExportSiteOptions & { format?: typeof SITE_BUNDLE_FORMAT },
): Promise<SiteBundleV1>;
export async function exportSite(
  from: StoragePair,
  siteId: string,
  options: ExportSiteOptions & { format: typeof SITE_BUNDLE_FORMAT_V2 },
): Promise<SiteBundleV2>;
export async function exportSite(
  from: StoragePair,
  siteId: string,
  options?: ExportSiteOptions,
): Promise<SiteBundle>;
export async function exportSite(
  from: StoragePair,
  siteId: string,
  options: ExportSiteOptions = {},
): Promise<SiteBundle> {
  const format = options.format ?? SITE_BUNDLE_FORMAT;
  if (!isSiteBundleFormat(format)) throw new Error(`unsupported bundle format ${String(format)}`);
  const v2 = format === SITE_BUNDLE_FORMAT_V2;
  const nodes = await from.sql.all<NodeRow>(
    `SELECT ${NODE_COLUMNS} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
  const siteNode = nodes.find((n) => n.kind === "site");
  if (!siteNode) throw new Error(`source has no site ${siteId}`);
  const projectId = (JSON.parse(siteNode.body) as { projectId?: string }).projectId;
  const project = projectId
    ? await from.sql.get<ProjectRow>("SELECT * FROM projects WHERE id = ?", [projectId])
    : undefined;
  const rows = await readSnapshotRows(from.sql, siteId);
  const stored = await storedTrees(from.sql, siteId, rows);
  const history = { rows, stored };
  // `@1` carries each row's v1 body: a header-only row's `nodes` come from its tree (#685).
  const snapshots: SnapshotRow[] = v2 ? rows : rows.map((r) => bundleV1Row(r, stored));
  const blobs = await readBodies(from, siteId, history, options.skipBlobs);
  const purgedRows = await siteTakedowns(from.sql, siteId);
  const media = await bundleMedia(from, siteId, history, {
    nodes,
    blobs,
    purged: new Set(purgedRows.map((r) => r.sha256)),
  });
  const rest = {
    ...(media.length > 0 ? { media } : {}),
    ...(purgedRows.length > 0 ? { purged: purgedRows } : {}),
  };
  const head = { siteId, ...(project ? { project } : {}), nodes };
  if (!v2) return { format: SITE_BUNDLE_FORMAT, ...head, snapshots, blobs, ...rest };
  const trees = await treeSnapshotRows({
    rows,
    stored,
    blobs,
    size: async (hash) => (await headNodeBody(from.blobs, siteId, hash))?.size,
  });
  return {
    format: SITE_BUNDLE_FORMAT_V2,
    ...head,
    snapshots: trees.snapshots,
    blobs,
    buckets: trees.buckets,
    ...rest,
  };
}

/**
 * Copies the media bytes a bundle needs from one blob store to another (missing ones only),
 * verified by SHA-256 on the way in. Streams when both stores can.
 */
export async function copyMediaBlobs(
  from: BlobStore,
  to: BlobStore,
  siteId: string,
  media: readonly BundleMedia[],
): Promise<number> {
  let copied = 0;
  for (const m of media) {
    const key = mediaBlobKey(siteId, m.sha256);
    if (await to.head(key)) continue;
    if (from.getStream && to.putStream) {
      const s = await from.getStream(key);
      if (!s) throw new InvariantError("missing_media", `the source has no bytes for ${m.sha256}`);
      await to.putStream(key, s.body, { size: s.size, sha256: m.sha256, contentType: m.mediaType });
    } else {
      const bytes = await from.get(key);
      if (!bytes)
        throw new InvariantError("missing_media", `the source has no bytes for ${m.sha256}`);
      await to.put(key, bytes, { sha256: m.sha256, contentType: m.mediaType });
    }
    copied++;
  }
  return copied;
}

/**
 * Applies a bundle to `to`. Every check and read runs first (`prepareImport`), so a refused bundle
 * writes nothing; then node bodies and snapshots land, then the project row and the node set in
 * one atomic batch, then the media ledger, all planned. Only a storage failure can stop it
 * between those writes; the next import of the bundle completes it. Refuses to overwrite diverged
 * nodes unless `mode: "replace"`, and in any mode to overwrite a node that changed after the plan
 * read it (`SiteChangedError`, 409 `site_changed`): the site's nodes, hosts, references and project
 * row are then as they were, and only bodies and history snapshots were added.
 */
export async function importSite(
  to: StoragePair,
  bundle: SiteBundle,
  options: CopySiteOptions = {},
): Promise<CopySiteResult> {
  const log = options.log ?? (() => {});
  const plannedAt = Date.now();
  const { plan, writes } = await prepareImport(to, bundle, { ...options, report: false });

  // 1. Node bodies the target's site key lacks, verified against their content hash by the plan,
  // under the site key (RFC-0059 3a-B2). They land before the first batch's guard and import hold
  // (`gc/import-hold.ts`): a body just written is inside the sweep's 24 h grace on `uploaded`, so
  // no sweep in between takes it (pinned by `testing-site-bodies.ts`).
  const encoder = new TextEncoder();
  for (const b of writes.blobs)
    await to.blobs.put(nodeBodyKey(plan.siteId, b.hash), encoder.encode(b.text), {
      contentType: "application/json",
    });
  log(`blobs: ${writes.blobs.length} uploaded`);
  // #840: after a long upload, the bodies the plan found held, again (`gc/import-recheck.ts`).
  await recheckHeldBodies(to.blobs, plan.siteId, writes.held, { plannedAt, now: Date.now() });
  // 2. Snapshots: immutable, the missing ones, each with its tree (records first).
  await runBatches(to.sql, writes.snapshots);
  await runBatches(to.sql, writes.history);
  // 3. The project row (if missing), the node set, its reference index and hostnames: one batch.
  // Its first guard refuses a site that changed since the plan (`SiteChangedError`, #928), its
  // pointer guard a published snapshot folded since (#677).
  if (writes.batch.length > 0)
    await runNodeBatch(to.sql, writes.batch, writes.guard).catch(gcConflict(plan.siteId));
  // 4. The media ledger; taken-down bytes never survive a copy.
  await runBatches(to.sql, writes.ledger);
  for (const key of writes.takedowns) await to.blobs.delete(key);
  // 5. RFC-0042 §4: list values of the new node set (until then, listings scan; the job resumes).
  if (!plan.unchanged)
    await rebuildListValues(to.sql, { siteId: plan.siteId, budget: IMPORT_LIST_BUDGET }).catch(
      (e: unknown) => log(`list values: not rebuilt yet (${(e as Error).message})`),
    );
  log(
    `snapshots: ${plan.snapshots.length} added; nodes: ${plan.unchanged ? "unchanged" : `${writes.inserted} written, ${writes.deleted} replaced`}`,
  );
  return {
    nodes: { inserted: writes.inserted, deleted: writes.deleted, unchanged: plan.unchanged },
    snapshots: plan.snapshots.length,
    blobs: writes.blobs.length,
    ...(plan.unknownBlocks ? { unknownBlocks: plan.unknownBlocks } : {}),
  };
}

/** `importSite(to, exportSite(from))`, skipping blobs the target already has. */
export async function copySite(
  from: StoragePair,
  to: StoragePair,
  siteId: string,
  options: CopySiteOptions = {},
): Promise<CopySiteResult> {
  const leftOut = new Set<string>();
  const bundle = await exportSite(from, siteId, {
    // The target's site key (RFC-0059 3a-B2): a body it holds only globally is sent and written.
    skipBlobs: async (hash) => {
      const held = (await to.blobs.head(nodeBodyKey(siteId, hash))) !== null;
      if (held) leftOut.add(hash);
      return held;
    },
  });
  // Media bytes first (RFC-0004 §4.7), then the bundle.
  await copyMediaBlobs(from.blobs, to.blobs, siteId, bundle.media ?? []);
  return importSite(to, bundle, options).catch((e: unknown) => {
    // #876: the plan ends its refusal with the hash it misses. One the target held a moment ago was
    // swept meanwhile, and the rerun sends it; any other is the bundle's own fault.
    if (e instanceof Error && leftOut.has(e.message.slice(-64)))
      throw new GcInProgressError(siteId);
    throw e;
  });
}
