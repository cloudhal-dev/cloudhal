/**
 * What an import needs that the site lacks, and the objects it sends (RFC-0063 §3, #986): node
 * bodies, then the tree records that name them.
 *
 * **A page is stored only once all of it is checked.** A body passes the checks of a bundle's
 * bodies (`sync-checks.ts`), as the node it says it is; `site_import_bodies` then holds that node.
 * A record passes those of a bundle's trees (`sync-import-bundle.ts`), and each of its refs must be
 * a row of that table: the same body, node, version and size. So `snapshot_buckets` holds only
 * records whose bodies the site has, and a record that is there already needs no body asked for.
 *
 * **A body the site had before** is looked at once an import: read and checked like a new one,
 * unless the site's history has it as exactly that node. Only the site's own key counts; a body
 * under the old global key is sent again (RFC-0059 3a-B2). While the hold lasts no sweep takes any
 * of them; one that a sweep before it was deleting fails the batch (`gc_in_progress`).
 *
 * Bodies travel canonical and are stored so. Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { BLOB_CONCURRENCY, eachLimited } from "../concurrency.ts";
import type { ObjectRow } from "../export-pages/types.ts";
import { gcGuard } from "../gc/guard.ts";
import { canonicalJson, sha256Hex } from "../hash.ts";
import { nodeBodyKey } from "../node-bodies.ts";
import {
  BUCKET_MAX_REFS,
  type BucketWrite,
  isLeaf,
  type TreeEntry,
  type TreeRef,
  toNodeRef,
  utf8Bytes,
} from "../snapshot-tree.ts";
import { bucketStatements } from "../snapshot-tree-sql.ts";
import type { BundleMedia } from "../sync-bundle.ts";
import { recordOf } from "../sync-bundle-trees.ts";
import { assertSnapshotCatalog } from "../sync-catalog.ts";
import { assertNodeBody, assertSnapshotFieldTypes } from "../sync-checks.ts";
import { recorded } from "../sync-held-bodies.ts";
import { assertEntries, commonPrefix, oddTree, readLeaf } from "../sync-import-bundle.ts";
import { planLedger } from "../sync-ledger.ts";
import { mediaOnTarget } from "../sync-plan.ts";
import { distinct, isBodyRef, isCount, isHash, isId, isRecord, listOf } from "./check.ts";
import type { ImportContext } from "./context.ts";
import { type OpenImport, runImportBatch } from "./state.ts";
import { type BodyRow, MISSING_NAMES, type MissingAnswer, type ObjectsUpload } from "./types.ts";

interface CheckedBody {
  readonly ref: TreeRef;
  /** Its text as the site stores it. */
  readonly text: string;
  readonly body: unknown;
}

const insertBodies = (siteId: string, refs: readonly TreeRef[]): SqlStatement => ({
  sql: `INSERT OR IGNORE INTO site_import_bodies (site_id, node_id, kind, rev, hash, bytes)
SELECT ?, ${[0, 1, 2, 3, 4].map((i) => `json_extract(value, '$[${i}]')`).join(", ")} FROM json_each(?)`,
  params: [siteId, JSON.stringify(refs)],
});

/** The gates every body of a snapshot passes (`prepareImport`); returns the unknown block names. */
async function assertBodies(ctx: ImportContext, bodies: readonly CheckedBody[]): Promise<string[]> {
  const { siteId, target } = ctx;
  const all = bodies.map((b) => ({ hash: b.ref[3], body: b.body }));
  const kinds = new Map(bodies.map((b) => [b.ref[3], b.ref[1] as string]));
  const sites = new Set(bodies.flatMap((b) => (b.ref[1] === "site" ? [b.ref[3]] : [])));
  await assertSnapshotFieldTypes(siteId, all, sites, target.fieldTypes);
  return assertSnapshotCatalog(siteId, all, kinds, target.catalog);
}

/** A body and its node, checked; undefined when the text is not what `hash` names. */
async function checkedBody(
  siteId: string,
  ref: NodeRef,
  text: string,
): Promise<CheckedBody | undefined> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const canonical = canonicalJson(body);
  if ((await sha256Hex(canonical)) !== ref.hash) return undefined;
  assertNodeBody(siteId, ref.hash, body, [ref]);
  const bytes = utf8Bytes(canonical);
  return { ref: [ref.id, ref.kind, ref.rev, ref.hash, bytes], text: canonical, body };
}

// ── missing ──

/** Which of `hashes` the site's tree records have. */
async function storedRecords(ctx: ImportContext, hashes: readonly string[]): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const rows = await ctx.to.sql.all<{ hash: string }>(
    "SELECT hash FROM snapshot_buckets WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))",
    [ctx.siteId, JSON.stringify(hashes)],
  );
  return new Set(rows.map((r) => r.hash));
}

async function storedSnapshots(ctx: ImportContext, ids: readonly string[]) {
  if (ids.length === 0) return { missing: [], folded: [] };
  const rows = await ctx.to.sql.all<{ id: string; folded: number }>(
    "SELECT id, squashed_into IS NOT NULL AS folded FROM snapshots WHERE site_id = ? AND id IN (SELECT value FROM json_each(?))",
    [ctx.siteId, JSON.stringify(ids)],
  );
  const has = new Set(rows.map((r) => r.id));
  return {
    missing: ids.filter((id) => !has.has(id)),
    folded: rows.filter((r) => r.folded).map((r) => r.id),
  };
}

/** The bodies this import has checked, by hash. */
async function checkedBefore(
  sql: SqlDriver,
  siteId: string,
  hashes: readonly string[],
): Promise<Map<string, TreeRef>> {
  if (hashes.length === 0) return new Map();
  const rows = await sql.all<{
    hash: string;
    kind: NodeRef["kind"];
    node_id: string;
    rev: number;
    bytes: number;
  }>(
    "SELECT hash, kind, node_id, rev, bytes FROM site_import_bodies WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))",
    [siteId, JSON.stringify(hashes)],
  );
  return new Map(rows.map((r) => [r.hash, [r.node_id, r.kind, r.rev, r.hash, r.bytes]]));
}

/** The body under the site's own key as the node `ref` names; undefined without one. */
async function heldBody(
  ctx: ImportContext,
  ref: TreeRef,
  known: boolean,
): Promise<{ readonly ref: TreeRef; readonly read?: CheckedBody } | undefined> {
  const { siteId, to } = ctx;
  const key = nodeBodyKey(siteId, ref[3]);
  // A site body is read always: its field types may be more than this site's renderer reads.
  if (known && ref[1] !== "site") {
    const head = await to.blobs.head(key);
    return head ? { ref: [ref[0], ref[1], ref[2], ref[3], head.size] } : undefined;
  }
  const data = await to.blobs.get(key);
  if (!data) return undefined;
  const read = await checkedBody(siteId, toNodeRef(ref), new TextDecoder().decode(data));
  // Damaged: sent again, it replaces this one.
  if (!read) return undefined;
  return { ref: [ref[0], ref[1], ref[2], ref[3], data.byteLength], read };
}

async function missingBodies(ctx: ImportContext, open: OpenImport, asked: readonly TreeRef[]) {
  const { siteId, to, limits } = ctx;
  const have = await checkedBefore(
    to.sql,
    siteId,
    asked.map((r) => r[3]),
  );
  const rest = asked.filter((r) => !have.has(r[3]));
  const known = await recorded(to.sql, siteId, rest.map(toNodeRef));
  const missing: string[] = [];
  const held: TreeRef[] = [];
  let at = 0;
  let bytes = 0;
  // In small groups, so that what is read at once stays small whatever the bodies are.
  while (at < rest.length && at < limits.rows && bytes < limits.bytes) {
    const group = rest.slice(at, Math.min(at + BLOB_CONCURRENCY, limits.rows));
    at += group.length;
    const found: CheckedBody[] = [];
    await eachLimited(group, BLOB_CONCURRENCY, async (ref) => {
      const body = await heldBody(ctx, ref, known.has(ref[3]));
      if (!body) {
        missing.push(ref[3]);
        return;
      }
      held.push(body.ref);
      if (!body.read) return;
      bytes += body.ref[4];
      found.push(body.read);
    });
    // Its gates again: the renderer may be another one than when the body was written.
    const sites = found.filter((b) => b.ref[1] === "site");
    const all = sites.map((b) => ({ hash: b.ref[3], body: b.body }));
    await assertSnapshotFieldTypes(
      siteId,
      all,
      new Set(all.map((b) => b.hash)),
      ctx.target.fieldTypes,
    );
  }
  await runImportBatch(to.sql, { open, now: ctx.now() }, [
    ...gcGuard(
      siteId,
      held.map((r) => r[3]),
      open.startedAt,
    ),
    ...(held.length > 0 ? [insertBodies(siteId, held)] : []),
  ]);
  for (const ref of held) have.set(ref[3], ref);
  return {
    bodies: missing.sort(),
    left: rest.slice(at).map((r) => r[3]),
    sizes: asked.flatMap((r) => {
      const bytesHere = have.get(r[3])?.[4];
      return bytesHere === undefined || bytesHere === r[4]
        ? []
        : [[r[3], bytesHere] as [string, number]];
    }),
  };
}

export async function missingObjects(
  ctx: ImportContext,
  open: OpenImport,
  query: unknown,
): Promise<MissingAnswer> {
  const q = isRecord(query) ? query : {};
  const max = MISSING_NAMES;
  const bodies = listOf(q.bodies, { what: "bodies", max, is: isBodyRef });
  const buckets = listOf(q.buckets, { what: "buckets", max, is: isHash });
  const snapshots = listOf(q.snapshots, { what: "snapshots", max, is: isId });
  if (!distinct(bodies.map((r) => r[3]))) throw new Error("a body is named twice");
  const records = await storedRecords(ctx, buckets);
  const rows = await storedSnapshots(ctx, snapshots);
  // Always, as it renews the hold.
  const found = await missingBodies(ctx, open, bodies);
  return {
    ...found,
    buckets: buckets.filter((h) => !records.has(h)),
    snapshots: rows.missing,
    folded: rows.folded,
  };
}

// ── objects ──

const isObjectRow = (v: unknown): v is ObjectRow =>
  isRecord(v) && isHash(v.hash) && typeof v.body === "string";

const isBodyRow = (v: unknown): v is BodyRow =>
  isRecord(v) &&
  typeof v.body === "string" &&
  isBodyRef([v.id, v.kind, v.rev, v.hash, 0]) &&
  isObjectRow(v);

async function readBody(siteId: string, row: BodyRow): Promise<CheckedBody> {
  const { id, kind, rev, hash } = row;
  const body = await checkedBody(siteId, { id, kind, rev, hash } as NodeRef, row.body);
  if (!body) throw new Error(`blob ${hash} does not match its content`);
  return body;
}

/** Leaves of split buckets one request may have read; only a site of a million nodes has any. */
const MAX_LEAVES = 512;

/** The entries of the stored leaves `hashes`, for the split buckets over them. */
async function storedLeaves(
  ctx: ImportContext,
  hashes: readonly string[],
  keys: Map<string, string>,
): Promise<Map<string, TreeEntry>> {
  if (hashes.length > MAX_LEAVES) throw new Error("too many split buckets in one request");
  const out = new Map<string, TreeEntry>();
  for (const hash of hashes) {
    const row = await ctx.to.sql.get<{ body: string }>(
      "SELECT body FROM snapshot_buckets WHERE site_id = ? AND hash = ?",
      [ctx.siteId, hash],
    );
    const record = recordOf(() => row?.body, hash);
    if (!isLeaf(record)) throw oddTree(`snapshot tree record ${hash}`);
    const { prefix, bytes } = await readLeaf(`snapshot tree record ${hash}`, record.refs, keys);
    out.set(hash, [prefix, hash, record.refs.length, bytes, 1]);
  }
  return out;
}

interface Records {
  readonly writes: BucketWrite[];
  /** Every ref of the leaves. */
  readonly refs: TreeRef[];
}

async function readRecords(ctx: ImportContext, rows: readonly ObjectRow[]): Promise<Records> {
  const writes: BucketWrite[] = [];
  const refs: TreeRef[] = [];
  const leaves = new Map<string, TreeEntry>();
  const splits: { hash: string; body: string; entries: readonly TreeEntry[] }[] = [];
  const keys = new Map<string, string>();
  for (const { hash, body } of rows) {
    if ((await sha256Hex(body)) !== hash)
      throw new Error(`snapshot tree record ${hash} does not match its content`);
    const record = recordOf(() => body, hash);
    if (canonicalJson(record) !== body) throw new Error(`snapshot tree record ${hash} is odd`);
    if (!isLeaf(record)) {
      splits.push({ hash, body, entries: record.buckets });
      continue;
    }
    if (!record.refs.every(isBodyRef)) throw new Error(`snapshot tree record ${hash} is odd`);
    const what = `snapshot tree record ${hash}`;
    const { prefix, bytes } = await readLeaf(what, record.refs, keys);
    if (prefix.length < 2) throw oddTree(what);
    leaves.set(hash, [prefix, hash, record.refs.length, bytes, 1]);
    for (const ref of record.refs) refs.push(ref);
    writes.push({ hash, body, refs: record.refs.length, bytes });
  }
  const named = [...new Set(splits.flatMap((s) => s.entries.map((e) => e[1])))];
  const stored = await storedLeaves(
    ctx,
    named.filter((h) => !leaves.has(h)),
    keys,
  );
  for (const { hash, body, entries } of splits) {
    const what = `snapshot tree record ${hash}`;
    const are = entries.map((e) => (leaves.get(e[1]) ?? stored.get(e[1])) as TreeEntry);
    assertEntries(what, entries, are);
    const count = entries.reduce((n, e) => n + e[2], 0);
    const prefix = entries.map((e) => e[0]).reduce(commonPrefix, entries[0]?.[0] ?? "");
    if (prefix.length < 2 || entries.some((e) => e[0].length !== 4) || count <= BUCKET_MAX_REFS)
      throw oddTree(what);
    const bytes = entries.reduce((n, e) => n + e[3], 0);
    writes.push({ hash, body, refs: count, bytes });
  }
  return { writes, refs };
}

/** Every ref is a body this import has checked, as that node and with that size. */
async function assertRefsChecked(
  ctx: ImportContext,
  refs: readonly TreeRef[],
  here: readonly CheckedBody[],
): Promise<void> {
  const text = (r: TreeRef) => JSON.stringify(r.slice(0, 5));
  const mine = new Set(here.map((b) => text(b.ref)));
  const rest = refs.filter((r) => !mine.has(text(r)));
  if (rest.length === 0) return;
  const bad = await ctx.to.sql.get<{ hash: string }>(
    `SELECT json_extract(r.value, '$[3]') AS hash FROM json_each(?) r
LEFT JOIN site_import_bodies b ON b.site_id = ? AND b.hash = json_extract(r.value, '$[3]')
  AND b.node_id = json_extract(r.value, '$[0]') AND b.kind = json_extract(r.value, '$[1]')
  AND b.rev = json_extract(r.value, '$[2]') AND b.bytes = json_extract(r.value, '$[4]')
WHERE b.hash IS NULL LIMIT 1`,
    [JSON.stringify(rest), ctx.siteId],
  );
  if (bad)
    throw new Error(`a tree record names blob ${bad.hash} as a node this import has not checked`);
}

export async function putObjects(
  ctx: ImportContext,
  open: OpenImport,
  upload: ObjectsUpload | unknown,
): Promise<void> {
  const { siteId, to, limits } = ctx;
  const u = isRecord(upload) ? upload : {};
  const max = limits.rows;
  const bodyRows = listOf(u.bodies, { what: "bodies", max, is: isBodyRow });
  const bucketRows = listOf(u.buckets, { what: "buckets", max, is: isObjectRow });
  const mediaRows = listOf(u.media, {
    what: "media",
    max,
    is: (m): m is BundleMedia => isRecord(m) && isHash(m.sha256) && isCount(m.bytes),
  });
  const bodies: CheckedBody[] = [];
  for (const row of bodyRows) bodies.push(await readBody(siteId, row));
  const unknown = await assertBodies(ctx, bodies);
  const { writes, refs } = await readRecords(ctx, bucketRows);
  await assertRefsChecked(ctx, refs, bodies);
  const media = { siteId, nodes: [], media: [...mediaRows] };
  await mediaOnTarget(to, media, { report: false, down: new Set() });
  // Only now: a page with one bad object stores none of them. A body just written is inside the
  // sweep's grace, as `importSite`'s.
  const encoder = new TextEncoder();
  await eachLimited(bodies, BLOB_CONCURRENCY, async (b) => {
    await to.blobs.put(nodeBodyKey(siteId, b.ref[3]), encoder.encode(b.text), {
      contentType: "application/json",
    });
  });
  const now = ctx.now();
  const plan = ctx.withUnknown(open.plan, unknown);
  await runImportBatch(to.sql, { open, now, plan }, [
    ...gcGuard(
      siteId,
      // Those the records name too: a sweep that was asleep may have taken one since it was looked
      // at. From here on the records hold them.
      [...bodies.map((b) => b.ref[3]), ...refs.map((r) => r[3])],
      open.startedAt,
    ),
    ...(bodies.length > 0
      ? [
          insertBodies(
            siteId,
            bodies.map((b) => b.ref),
          ),
        ]
      : []),
    ...bucketStatements(siteId, { writes }, new Date(now).toISOString()),
    ...planLedger(media),
  ]);
}
