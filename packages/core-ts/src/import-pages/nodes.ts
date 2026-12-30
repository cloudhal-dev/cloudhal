/**
 * The staged nodes of an import in pages (RFC-0063 §3, #986). Nothing of them shows on the site
 * before the commit.
 *
 * **A page passes a bundle's checks** (`checkBundle` and what `prepareImport` asks of the target),
 * read beside the site node the commit will leave: the import's, which therefore goes first of
 * all, or the target's own. What only all nodes together can break (two with one path) the
 * database's unique keys refuse in the commit.
 *
 * **The site node keeps the target's settings** (`keepTargetSettings`), here and not in the CLI,
 * so the publish pointer an older copy carries never counts. When nothing else is left to change
 * the node is not staged at all.
 *
 * References (`asset_refs`, `entry_refs`) are worked out here, a page at a time, and only put in
 * place by the commit. Worker-safe.
 */
import type { Asset, ContentEntry, Site } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { InvariantError } from "../errors.ts";
import { canonicalJson } from "../hash.ts";
import { checkHosts, hostsOf } from "../hosts.ts";
import { siteFieldDefinitions } from "../media/field-refs.ts";
import { nodeAssetRefs } from "../media/refs-rebuild.ts";
import { entryRefItemsOf } from "../references/rebuild.ts";
import { utf8Bytes } from "../snapshot-tree.ts";
import {
  type BundlePurge,
  type NodeRow,
  type ProjectRow,
  SITE_BUNDLE_FORMAT,
  SyncConflictError,
} from "../sync-bundle.ts";
import { assertIdsFree, assertTimeZone, checkBundle } from "../sync-checks.ts";
import { NODE_CHUNK_BYTES, NODE_COLUMNS, SiteChangedError, stagedMeta } from "../sync-nodes.ts";
import { mediaOnTarget } from "../sync-plan.ts";
import { keepTargetSettings } from "../sync-published.ts";
import { distinct, isCount, isHash, isId, isPlainText, isRecord, listOf } from "./check.ts";
import type { ImportContext } from "./context.ts";
import { definitionsKey, redefinedCollections, siteContent, siteState } from "./site.ts";
import { type ImportPlanState, type OpenImport, runImportBatch } from "./state.ts";
import {
  MAX_STAGED_NODES,
  MAX_STAGED_TAKEDOWNS,
  type NodesStaged,
  type NodesUpload,
  type StagedNode,
} from "./types.ts";

export function tooManyNodes(
  siteId: string,
  count: number,
  limit = MAX_STAGED_NODES,
): InvariantError {
  return new InvariantError(
    "too_large",
    `the import of site ${siteId} changes ${count} nodes, and one import takes at most ${limit}: they are put in place in one step, which the database has to finish in time`,
    { siteId, nodes: count, limit },
  );
}

const isNodeRow = (v: unknown): v is NodeRow =>
  isRecord(v) &&
  isId(v.id) &&
  typeof v.site_id === "string" &&
  typeof v.kind === "string" &&
  isPlainText(v.key, 100_000) &&
  isCount(v.rev) &&
  isHash(v.hash) &&
  typeof v.body === "string" &&
  isPlainText(v.created_at, 64) &&
  isPlainText(v.updated_at, 64);

const isStaged = (v: unknown): v is StagedNode =>
  isRecord(v) &&
  isId(v.id) &&
  (v.base === null || isHash(v.base)) &&
  (v.node === null || (isNodeRow(v.node) && v.node.id === v.id));

/** The site's own node row. */
export const targetSite = (ctx: ImportContext): Promise<NodeRow | undefined> =>
  ctx.to.sql.get<NodeRow>(
    `SELECT ${NODE_COLUMNS} FROM nodes WHERE id = ? AND site_id = ? AND kind = 'site'`,
    [ctx.siteId, ctx.siteId],
  );

/** The site node this import has staged, as a row. */
export async function stagedSite(ctx: ImportContext): Promise<NodeRow | undefined> {
  const { siteId } = ctx;
  const row = await ctx.to.sql.get<{ body: string; meta: string }>(
    "SELECT body, meta FROM site_import_nodes WHERE site_id = ? AND node_id = ?",
    [siteId, siteId],
  );
  if (!row) return undefined;
  const [kind, key, rev, hash, created_at, updated_at] = JSON.parse(row.meta) as [
    ...[kind: string, key: string, rev: number, hash: string],
    ...[created: string, updated: string],
  ];
  return {
    id: siteId,
    site_id: siteId,
    kind,
    key,
    rev,
    hash,
    body: row.body,
    created_at,
    updated_at,
  };
}

/**
 * The target's site node, unless more than its publish pointer changed since the import read it;
 * `definitions` are those the staged entries were read with. `writes`: the import writes the node.
 */
export async function followedSite(
  ctx: ImportContext,
  plan: ImportPlanState,
  own: NodeRow | undefined,
  writes = plan.siteStaged === true,
): Promise<void> {
  const { siteId } = ctx;
  if (own?.hash === plan.site?.hash) return;
  const same = own && plan.site && (await siteContent(own.body)) === plan.site.content;
  if (same) return;
  // Someone else's edit of the site survives, unless this import writes the site too.
  const kept =
    own &&
    plan.site &&
    !writes &&
    plan.definitions === (await definitionsKey(JSON.parse(own.body) as Site));
  if (!kept) throw new SiteChangedError(siteId, [siteId]);
}

/** What the page's nodes are checked beside, and the plan with it. */
interface PageSite {
  readonly site: NodeRow;
  /** The row to stage; undefined when the page has none, or it equals the target's. */
  readonly staged?: StagedNode | undefined;
  readonly plan: ImportPlanState;
}

async function pageSite(
  ctx: ImportContext,
  open: OpenImport,
  sent: StagedNode | undefined,
): Promise<PageSite> {
  const { siteId } = ctx;
  const own = await targetSite(ctx);
  await followedSite(ctx, open.plan, own, sent !== undefined || open.plan.siteStaged);
  if (sent) {
    if (!sent.node) throw new Error("an import cannot delete its site");
    if (sent.base !== (open.plan.site?.hash ?? null)) throw new SiteChangedError(siteId, [siteId]);
    const [site] = await keepTargetSettings([sent.node], own ? [own] : [], siteId, {
      published: true,
      history: true,
    });
    const next = site as NodeRow;
    const body = JSON.parse(next.body) as Site;
    const was = own && (JSON.parse(own.body) as Site);
    const staged = next.hash !== own?.hash;
    const plan: ImportPlanState = {
      ...open.plan,
      site: own && (await siteState(own)),
      siteStaged: staged,
      definitions: await definitionsKey(body),
      redefined: staged && was ? redefinedCollections(was, body) : [],
    };
    return staged
      ? { site: next, staged: { id: siteId, base: own?.hash ?? null, node: next }, plan }
      : { site: next, plan };
  }
  const site = open.plan.siteStaged ? await stagedSite(ctx) : own;
  if (!site) throw new Error("the site's node goes first");
  return { site, plan: open.plan };
}

/** `site_import_nodes.refs`: `a` for `asset_refs`, `e` for `entry_refs`; null without any. */
function refsOf(site: Site, row: NodeRow): string | null {
  const a = nodeAssetRefs(siteFieldDefinitions(site), row).map((r) => [r.assetId, r.field]);
  const e =
    row.kind === "contentEntry"
      ? entryRefItemsOf(site, row.id, JSON.parse(row.body) as ContentEntry).map((r) => [
          ...[r.t, r.c, r.f, r.k],
          ...[r.h, r.s],
        ])
      : [];
  if (a.length === 0 && e.length === 0) return null;
  return JSON.stringify({ a: [...new Map(a.map((r) => [JSON.stringify(r), r])).values()], e });
}

const STAGE = `INSERT OR REPLACE INTO site_import_nodes (site_id, node_id, import_id, base_hash, body, meta, refs)`;
const STAGE_MANY = `${STAGE} SELECT ?, json_extract(value, '$[0]'), ?, ${[1, 2, 3, 4].map((i) => `json_extract(value, '$[${i}]')`).join(", ")} FROM json_each(?)`;

/** The statements that stage `nodes`, about 1 MB each; one larger than that goes alone. */
export function stageStatements(
  open: Pick<OpenImport, "siteId" | "id">,
  site: Site,
  nodes: readonly StagedNode[],
): SqlStatement[] {
  const { siteId, id } = open;
  const out: SqlStatement[] = [];
  let chunk: string[] = [];
  let bytes = 2;
  const flush = () => {
    if (chunk.length > 0)
      out.push({ sql: STAGE_MANY, params: [siteId, id, `[${chunk.join(",")}]`] });
    chunk = [];
    bytes = 2;
  };
  for (const { id: nodeId, base, node } of nodes) {
    // Canonical, as every stored body (RFC-0045 §2.1).
    const body = node && canonicalJson(JSON.parse(node.body));
    const values = [base, body, node && stagedMeta(node), node && refsOf(site, node)];
    const item = JSON.stringify([nodeId, ...values]);
    const size = utf8Bytes(item) + 1;
    if (bytes + size > NODE_CHUNK_BYTES) flush();
    if (size + 2 > NODE_CHUNK_BYTES) {
      out.push({
        sql: `${STAGE} VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [siteId, nodeId, id, ...values],
      });
      continue;
    }
    chunk.push(item);
    bytes += size;
  }
  flush();
  return out;
}

/** Those of `hashes` that the target's ledger has taken down. */
async function takenDown(ctx: ImportContext, hashes: readonly string[]): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const rows = await ctx.to.sql.all<{ sha256: string }>(
    "SELECT sha256 FROM media_blobs WHERE site_id = ? AND state = 'purged' AND sha256 IN (SELECT value FROM json_each(?))",
    [ctx.siteId, JSON.stringify(hashes)],
  );
  return new Set(rows.map((r) => r.sha256));
}

const isPurge = (v: unknown): v is BundlePurge => isRecord(v) && isHash(v.sha256);

/** The contents the page's assets need are there, or are taken down with this import. */
async function assertAssetMedia(
  ctx: ImportContext,
  rows: readonly NodeRow[],
  purged: readonly BundlePurge[],
): Promise<void> {
  const nodes = rows.filter((r) => r.kind === "asset");
  const media = nodes.flatMap((r) => {
    const { storage, sha256, bytes, mediaType } = JSON.parse(r.body) as Asset;
    return storage.kind === "blob" ? [{ sha256, bytes, mediaType }] : [];
  });
  const down = await takenDown(
    ctx,
    media.map((m) => m.sha256),
  );
  await mediaOnTarget(
    ctx.to,
    {
      siteId: ctx.siteId,
      nodes: nodes.filter((r) => !down.has((JSON.parse(r.body) as Asset).sha256)),
      media: media.filter((m) => !down.has(m.sha256)),
      purged: [...purged],
    },
    { report: false, down },
  );
}

export async function putNodes(
  ctx: ImportContext,
  open: OpenImport,
  upload: NodesUpload | unknown,
): Promise<NodesStaged> {
  const { siteId, to, target } = ctx;
  const u = isRecord(upload) ? upload : {};
  if (!isCount(u.total)) throw new Error("total must be the number of nodes the import stages");
  if (u.total > MAX_STAGED_NODES) throw tooManyNodes(siteId, u.total);
  const nodes = listOf(u.nodes, { what: "nodes", max: ctx.limits.rows, is: isStaged });
  if (!distinct(nodes.map((n) => n.id))) throw new Error("a node appears twice");
  const count = await stagedCount(ctx);
  if (count + nodes.length > MAX_STAGED_NODES) throw tooManyNodes(siteId, count + nodes.length);
  const sent = nodes.find((n) => n.id === siteId);
  if (sent && count > 0 && !open.plan.siteStaged) throw new Error("the site's node goes first");
  if (nodes.some((n) => n.node === null && n.base === null))
    throw new Error("a node to delete has no base");
  // A site that is there is overwritten only by a push that says so.
  if (open.mode === "bootstrap" && open.plan.site && nodes.length > 0)
    throw new SyncConflictError(
      siteId,
      nodes.map((n) => n.id),
    );
  const purged = listOf(u.purged, { what: "takedowns", max: MAX_STAGED_TAKEDOWNS, is: isPurge });
  const { site, staged: siteNode, plan } = await pageSite(ctx, open, sent);
  const rows = nodes.flatMap((n) => (n.node && n.id !== siteId ? [n.node] : []));
  const bundle = {
    format: SITE_BUNDLE_FORMAT,
    siteId,
    // The site as it was sent, then as the commit leaves it.
    nodes: [sent?.node ?? site, ...rows],
    snapshots: [],
    blobs: {},
    ...(u.project === undefined ? {} : { project: projectRow(u.project) }),
  };
  const { unknownBlocks } = await checkBundle(bundle, target);
  await assertTimeZone(to, siteId, bundle);
  if (siteNode) await checkHosts(to.sql, hostsOf(JSON.parse(site.body) as Site));
  await assertIdsFree(to, bundle);
  await assertAssetMedia(ctx, rows, [...(plan.purged ?? []), ...purged]);
  // The commit records those the target does not have.
  const known = await takenDown(
    ctx,
    purged.map((p) => p.sha256),
  );
  const takedowns = [...(plan.purged ?? []), ...purged.filter((p) => !known.has(p.sha256))];
  if (takedowns.length > MAX_STAGED_TAKEDOWNS)
    throw new Error(`at most ${MAX_STAGED_TAKEDOWNS} takedowns in one import`);
  const next: ImportPlanState = {
    ...plan,
    ...(bundle.project ? { project: bundle.project } : {}),
    ...(takedowns.length > 0
      ? { purged: [...new Map(takedowns.map((p) => [p.sha256, p])).values()] }
      : {}),
  };
  const all = [...(siteNode ? [siteNode] : []), ...nodes.filter((n) => n.id !== siteId)];
  const statements = stageStatements(open, JSON.parse(site.body) as Site, all);
  // A site node staged before that this one no longer changes.
  if (sent && !siteNode)
    statements.push({
      sql: "DELETE FROM site_import_nodes WHERE site_id = ? AND node_id = ?",
      params: [siteId, siteId],
    });
  await runImportBatch(
    to.sql,
    { open, now: ctx.now(), plan: ctx.withUnknown(next, unknownBlocks) ?? next },
    statements,
  );
  return { staged: all.length };
}

export async function stagedCount(ctx: ImportContext): Promise<number> {
  const row = await ctx.to.sql.get<{ n: number }>(
    "SELECT count(*) AS n FROM site_import_nodes WHERE site_id = ?",
    [ctx.siteId],
  );
  return Number(row?.n ?? 0);
}

/** `checkBundle` compares its columns with its body. */
function projectRow(v: unknown): ProjectRow {
  if (
    !isRecord(v) ||
    !isId(v.id) ||
    !isCount(v.rev) ||
    typeof v.body !== "string" ||
    !isPlainText(v.created_at, 64) ||
    !isPlainText(v.updated_at, 64)
  )
    throw new Error("the project row is malformed");
  const { id, rev, body, created_at, updated_at } = v;
  return { id, rev, body, created_at, updated_at };
}
