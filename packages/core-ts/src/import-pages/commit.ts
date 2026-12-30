/**
 * The commit of an import in pages (RFC-0063 §3–§4, #986): one atomic batch puts the staged nodes
 * in place, with everything that follows from them. Its first statement aborts it unless
 *
 * - the import is open and its hold still ours (`state.ts`);
 * - as many nodes are staged as the push says it sent;
 * - each node it writes or deletes is as the push read it (`base_hash`);
 * - the site's node is the one looked at here, a moment before the batch;
 * - no release is open: its pins point into the nodes that would change;
 * - every entry of a collection whose fields the import changes is staged.
 *
 * So an edit made since the push read the site is never overwritten, with `--replace` too, and one
 * of a node the import leaves alone survives beside it.
 *
 * **A publish while the import ran** moved only the site node's pointer. The staged site node takes
 * the new one (`keepTargetSettings`) and the commit goes on.
 *
 * **Asked again**, a committed import answers what it answered then: `state` and `result` are set
 * in the batch. What has to follow outside of it (bytes of taken-down media, list values, dropping
 * the staged rows) runs again until it is done. Worker-safe.
 */
import type { NodeRef, Site } from "@cloudhal/core-contracts";
import { isTransientD1Error, type SqlStatement, type SqlValue } from "@cloudhal/storage";
import { mediaBlobKey } from "../assets.ts";
import { isTranslationViolation, isUniqueViolation } from "../errors.ts";
import { checkHosts, hostStatements, hostsOf } from "../hosts.ts";
import { rebuildListValues } from "../list-values/backfill.ts";
import { siteListReset } from "../list-values/site-plan.ts";
import type { NodeRow } from "../sync-bundle.ts";
import { planLedger } from "../sync-ledger.ts";
import { placeStagedNodes, SiteChangedError, stagedMeta } from "../sync-nodes.ts";
import { projectToAdd } from "../sync-plan.ts";
import { importedPointer, keepTargetSettings } from "../sync-published.ts";
import { isCount, isRecord } from "./check.ts";
import type { ImportContext } from "./context.ts";
import { followedSite, stagedCount, stagedSite, targetSite, tooManyNodes } from "./nodes.ts";
import { siteState } from "./site.ts";
import {
  abortUnless,
  type CommittedImport,
  ImportGuardError,
  type ImportPlanState,
  importBatch,
  importFailure,
  type OpenImport,
  readImport,
  runImportBatch,
} from "./state.ts";
import { type CommitRequest, type ImportResult, MAX_STAGED_NODES } from "./types.ts";

/** Release states that still hold their nodes (`ReleaseService.openReleases`). */
const OPEN_RELEASE =
  "SELECT 1 FROM releases WHERE site_id = ? AND state IN ('draft', 'awaiting_approval', 'scheduled', 'running')";

/** A release was opened while the import ran; nothing was written (409 `schedules_pending`). */
export class OpenReleasesError extends Error {
  override readonly name = "OpenReleasesError";
  constructor(siteId: string) {
    super(`site ${siteId} has open releases, whose pinned versions an import would replace`);
  }
}

const STAGED = "site_import_nodes i WHERE i.site_id = ?";
const CHANGED = `site_import_nodes i LEFT JOIN nodes n ON n.id = i.node_id AND n.site_id = i.site_id
  WHERE i.site_id = ? AND n.hash IS NOT i.base_hash`;
/** Entries of the collections in a JSON list that are not staged. `;` follows `:` in ASCII. */
const LEFT_OUT = `json_each(?) c JOIN nodes n ON n.site_id = ? AND n.kind = 'contentEntry'
  AND n.key > c.value || ':' AND n.key < c.value || ';'
  WHERE NOT EXISTS (SELECT 1 FROM site_import_nodes i WHERE i.site_id = n.site_id AND i.node_id = n.id)`;

interface Commit {
  readonly open: OpenImport;
  readonly count: number;
  /** The target's site node now. */
  readonly own: NodeRow | undefined;
  /** The site node as the commit leaves it. */
  readonly site: NodeRow | undefined;
}

function guard({ siteId }: ImportContext, { open, count, own }: Commit): SqlStatement {
  const conditions: [string, SqlValue[]][] = [
    [`(SELECT count(*) FROM ${STAGED}) = ?`, [siteId, count]],
    [`NOT EXISTS (SELECT 1 FROM ${CHANGED})`, [siteId]],
    [
      "(SELECT hash FROM nodes WHERE id = ? AND site_id = ?) IS ?",
      [siteId, siteId, own?.hash ?? null],
    ],
    [`NOT EXISTS (${OPEN_RELEASE})`, [siteId]],
    [`NOT EXISTS (SELECT 1 FROM ${LEFT_OUT})`, [JSON.stringify(open.plan.redefined ?? []), siteId]],
  ];
  return abortUnless(siteId, {
    sql: conditions.map(([sql]) => sql).join("\n  AND "),
    params: conditions.flatMap(([, params]) => params),
  });
}

/** `asset_refs` and `entry_refs` of the staged nodes (`refsRebuild`, `entryRefsRebuild`). */
function references(siteId: string): SqlStatement[] {
  const mine = "SELECT node_id FROM site_import_nodes WHERE site_id = ?";
  const at = (n: number) => `json_extract(r.value, '$[${n}]')`;
  return [
    {
      sql: `DELETE FROM asset_refs WHERE site_id = ? AND (node_id IN (${mine})
  OR asset_id IN (${mine} AND body IS NULL))`,
      params: [siteId, siteId, siteId],
    },
    {
      sql: `INSERT INTO asset_refs (site_id, asset_id, node_id, node_kind, field)
SELECT i.site_id, a.id, i.node_id, json_extract(i.meta, '$[0]'), ${at(1)}
FROM site_import_nodes i JOIN json_each(i.refs, '$.a') r
JOIN nodes a ON a.id = ${at(0)} AND a.site_id = i.site_id AND a.kind = 'asset' WHERE i.site_id = ?`,
      params: [siteId],
    },
    {
      sql: `DELETE FROM entry_refs WHERE site_id = ? AND source_id IN (${mine})`,
      params: [siteId, siteId],
    },
    {
      sql: `INSERT INTO entry_refs (site_id, target_id, source_id, source_collection, field, root_key, shared, source_status)
SELECT i.site_id, ${at(0)}, i.node_id, ${[1, 2, 3, 4, 5].map(at).join(", ")}
FROM site_import_nodes i JOIN json_each(i.refs, '$.e') r WHERE i.site_id = ?`,
      params: [siteId],
    },
  ];
}

async function commitBatch(
  ctx: ImportContext,
  c: Commit,
  staged: { entries: number; deleted: number },
): Promise<{ batch: SqlStatement[]; result: ImportResult }> {
  const { siteId, to } = ctx;
  const { plan } = c.open;
  const now = ctx.now();
  const at = new Date(now).toISOString();
  const result: ImportResult = {
    nodes: { inserted: c.count - staged.deleted, deleted: staged.deleted },
    ...(plan.unknownBlocks?.length ? { unknownBlocks: plan.unknownBlocks } : {}),
  };
  const project = await projectToAdd(to, { project: plan.project });
  const site = c.site && (JSON.parse(c.site.body) as Site);
  const hosts = plan.siteStaged && site ? hostsOf(site) : [];
  await checkHosts(to.sql, hosts);
  // Listings scan a collection until its values are built again (`finish`).
  const lists =
    staged.entries > 0 || plan.siteStaged
      ? await siteListReset(siteId, site, { at, empty: () => false })
      : [];
  const batch = importBatch({ open: c.open, now, history: true }, [
    guard(ctx, c),
    ...(project ? [project] : []),
    ...(c.count === 0
      ? []
      : [
          ...placeStagedNodes(siteId, { actor: ctx.target.actor, at }, !c.own),
          ...lists,
          ...references(siteId),
        ]),
    ...(plan.siteStaged && c.site
      ? [
          ...importedPointer(siteId, [c.site]),
          ...hostStatements(hosts, { siteId, hash: c.site.hash }),
        ]
      : []),
    ...planLedger({ siteId, purged: [...(plan.purged ?? [])] }),
    {
      sql: "UPDATE site_imports SET state = 'committed', result = ? WHERE site_id = ? AND id = ?",
      params: [JSON.stringify(result), siteId, c.open.id],
    },
  ]);
  return { batch, result };
}

/** The staged site node over a target whose pointer moved; the import as it is then. */
async function mergeSite(ctx: ImportContext, open: OpenImport, own: NodeRow): Promise<void> {
  const { siteId, to } = ctx;
  const staged = await stagedSite(ctx);
  if (!staged) throw new Error("the staged site node is gone");
  const keep = { published: true, history: true };
  const [site] = await keepTargetSettings([staged], [own], siteId, keep);
  const next = site as NodeRow;
  const plan: ImportPlanState = { ...open.plan, site: await siteState(own) };
  await runImportBatch(to.sql, { open, now: ctx.now(), plan }, [
    {
      sql: "UPDATE site_import_nodes SET base_hash = ?, body = ?, meta = ? WHERE site_id = ? AND node_id = ?",
      params: [own.hash, next.body, stagedMeta(next), siteId, siteId],
    },
  ]);
}

/** Why the guard failed, as an error; undefined when the site's node moved: look again. */
async function guardFailure(ctx: ImportContext, c: Commit): Promise<Error | undefined> {
  const { siteId } = ctx;
  const { sql } = ctx.to;
  if (await sql.get(`${OPEN_RELEASE} LIMIT 1`, [siteId])) return new OpenReleasesError(siteId);
  const own = await targetSite(ctx);
  if (own?.hash !== c.own?.hash) return undefined;
  const ids = await sql.all<{ id: string }>(
    `SELECT i.node_id AS id FROM ${CHANGED} UNION SELECT n.id FROM ${LEFT_OUT} ORDER BY id`,
    [siteId, JSON.stringify(c.open.plan.redefined ?? []), siteId],
  );
  if (ids.length > 0)
    return new SiteChangedError(
      siteId,
      ids.map((r) => r.id),
    );
  const count = await stagedCount(ctx);
  if (count !== c.count)
    return new Error(`the import staged ${count} nodes, not ${c.count}; run it again`);
  return new ImportGuardError(siteId);
}

/** A unique key refused a staged node: who has its path or its place in a translation group. */
async function takenKeys(ctx: ImportContext): Promise<Error> {
  const slot = (body: string) =>
    `json_extract(${body}, '$.translation.group') = json_extract(i.body, '$.translation.group') AND json_extract(${body}, '$.locale') = json_extract(i.body, '$.locale')`;
  const rows = await ctx.to.sql.all<{ id: string }>(
    `SELECT DISTINCT n.id AS id FROM site_import_nodes i JOIN nodes n ON n.id <> i.node_id AND (
  (n.site_id = i.site_id AND n.kind = json_extract(i.meta, '$[0]') AND n.key = json_extract(i.meta, '$[1]'))
  OR (n.site_id = i.site_id AND n.kind = json_extract(i.meta, '$[0]') AND ${slot("n.body")}))
WHERE i.site_id = ? AND i.body IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM site_import_nodes s WHERE s.site_id = n.site_id AND s.node_id = n.id)
ORDER BY id`,
    [ctx.siteId],
  );
  return rows.length > 0
    ? new SiteChangedError(
        ctx.siteId,
        rows.map((r) => r.id),
      )
    : new Error(
        "two of the import's nodes have the same path or translation, or another site has the id of one",
      );
}

/** What a failed batch is thrown as; undefined to look at the site again. */
async function failureOf(
  ctx: ImportContext,
  c: Commit,
  error: unknown,
): Promise<unknown | undefined> {
  const why = await importFailure(ctx.to.sql, c.open, error, ctx.now());
  if (why instanceof ImportGuardError) return guardFailure(ctx, c);
  if (why !== error) return why;
  if (!isUniqueViolation(error) && !isTranslationViolation(error)) return error;
  // A host taken since the last look answers here.
  if (c.open.plan.siteStaged && c.site)
    await checkHosts(ctx.to.sql, hostsOf(JSON.parse(c.site.body) as Site));
  return takenKeys(ctx);
}

/** How often the commit looks at the site again: a publish now and then, not an endless race. */
const TRIES = 5;

const LIST_BUDGET = { entries: 1_000, ms: 5_000, statements: 200 };

/** What follows a commit, until it is done; none of it is needed for the site to be right. */
async function finish(ctx: ImportContext, id: string, plan: ImportPlanState): Promise<void> {
  const { siteId, to } = ctx;
  // Taken-down bytes never survive a copy.
  for (const p of plan.purged ?? []) await to.blobs.delete(mediaBlobKey(siteId, p.sha256));
  await rebuildListValues(to.sql, { siteId, budget: LIST_BUDGET }).catch(() => {
    // The admin's job goes on with them.
  });
  const mine = "EXISTS (SELECT 1 FROM site_imports WHERE site_id = ? AND id = ?)";
  await to.sql.batch([
    {
      sql: `DELETE FROM site_import_nodes WHERE site_id = ? AND ${mine}`,
      params: [siteId, siteId, id],
    },
    {
      sql: `DELETE FROM site_import_bodies WHERE site_id = ? AND ${mine}`,
      params: [siteId, siteId, id],
    },
    {
      sql: "UPDATE site_imports SET plan = NULL WHERE site_id = ? AND id = ?",
      params: [siteId, id],
    },
  ]);
}

/** A page or entry the import changed, for the live rooms: before and after it. */
export interface ChangedNodes {
  readonly before: readonly NodeRef[];
  readonly after: readonly NodeRef[];
}

/** Rooms told of one import. */
const MAX_TOLD = 200;

async function changedNodes(ctx: ImportContext): Promise<ChangedNodes> {
  const rows = await ctx.to.sql.all<{ id: string; base: string; meta: string }>(
    `SELECT node_id AS id, base_hash AS base, meta FROM ${STAGED} AND i.body IS NOT NULL
  AND i.base_hash <> json_extract(i.meta, '$[3]') AND json_extract(i.meta, '$[0]') IN ('page', 'contentEntry')
ORDER BY node_id LIMIT ?`,
    [ctx.siteId, MAX_TOLD],
  );
  const after = rows.map((r): NodeRef => {
    const [kind, , rev, hash] = JSON.parse(r.meta) as [NodeRef["kind"], string, number, string];
    return { id: r.id, kind, rev, hash };
  });
  return { before: after.map((n, i) => ({ ...n, hash: rows[i]?.base as string })), after };
}

const isCommitted = (i: OpenImport | CommittedImport): i is CommittedImport => "result" in i;

async function tryCommit(
  ctx: ImportContext,
  open: OpenImport,
  count: number,
): Promise<ImportResult | undefined> {
  const { siteId, to } = ctx;
  const own = await targetSite(ctx);
  await followedSite(ctx, open.plan, own);
  if (open.plan.siteStaged && own && own.hash !== open.plan.site?.hash) {
    await mergeSite(ctx, open, own);
    return undefined;
  }
  const site = open.plan.siteStaged ? await stagedSite(ctx) : own;
  if (!site) throw new Error(`the import has no site node for ${siteId}`);
  const staged = await to.sql.get<{ entries: number; deleted: number }>(
    `SELECT count(*) FILTER (WHERE body IS NULL) AS deleted,
  count(*) FILTER (WHERE body IS NULL OR json_extract(meta, '$[0]') = 'contentEntry') AS entries FROM ${STAGED}`,
    [siteId],
  );
  const c: Commit = { open, count, own, site };
  const { batch, result } = await commitBatch(ctx, c, {
    entries: Number(staged?.entries ?? 0),
    deleted: Number(staged?.deleted ?? 0),
  });
  try {
    await to.sql.batch(batch);
    return result;
  } catch (e) {
    // It may have landed: the next look at the import says so.
    if (isTransientD1Error(e)) return undefined;
    const why = await failureOf(ctx, c, e);
    if (why !== undefined) throw why;
    return undefined;
  }
}

/**
 * Commits the import `id`. `landed` is called with what changed, after the batch and before the
 * staged rows go.
 */
export async function commitImport(
  ctx: ImportContext,
  id: string,
  o: {
    request: CommitRequest | unknown;
    landed?: ((c: ChangedNodes) => Promise<void>) | undefined;
  },
): Promise<ImportResult> {
  const { siteId, to } = ctx;
  const count = isRecord(o.request) ? o.request.nodes : undefined;
  if (!isCount(count)) throw new Error("nodes must be the number of nodes staged");
  if (count > MAX_STAGED_NODES) throw tooManyNodes(siteId, count);
  const follow = async (plan: ImportPlanState) => {
    await o.landed?.(await changedNodes(ctx));
    await finish(ctx, id, plan);
  };
  for (let i = 0; i < TRIES; i++) {
    const open = await readImport(to.sql, siteId, id, ctx.now());
    if (isCommitted(open)) {
      if (open.plan) await follow(open.plan);
      return open.result;
    }
    const result = await tryCommit(ctx, open, count);
    if (!result) continue;
    await follow(open.plan);
    return result;
  }
  throw new SiteChangedError(siteId, [siteId]);
}
