/**
 * `SiteGraphStore.pageProposals` (RFC-0058 §6, phase C3): page proposals filed by live rooms,
 * read, previewed and decided by people. Accepting applies the chosen components onto the page as
 * it is now (`plan.ts`), as one ordinary page write with the agent as the writer (`via:
 * "proposal"`), so the page writer's checks run as for `updatePage` (catalog, Forms, captions,
 * gates), CAS on `rev` and guarded on the proposal still being `open` (#626); the decision is
 * written in the same `batch()`, anchored on the page's new hash (hard rule 4), and a snapshot
 * follows. Of two decisions at once one applies; the other is `proposal_decided`. Components that
 * no longer apply are reported, not a reason to refuse the rest.
 */
import type { Actor, Page, Site, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { NotFoundError } from "../errors.ts";
import { ID_PREFIX } from "../ids.ts";
import { shapeOf } from "../live/page-shape.ts";
import { type PendingSnapshot, snapshotOrPending } from "../overload.ts";
import { openRowsOfRuns, type ProposalListQuery, runIdsOf } from "../proposal-runs.ts";
import { ProposalError } from "../proposals.ts";
import type { NodeWriteOptions, SnapshotInput } from "../store/types.ts";
import { namesIn } from "../surfaces/catalog/names-in.ts";
import { type CatalogHolder, catalogOfSite, siteCatalogOf } from "../surfaces/catalog/support.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";
import { type PatchOptions, patchPage, SurfacePatchError } from "../surfaces/patch/page.ts";
import { appendToPageBranch, insertProposal, openPageBranch } from "./branch.ts";
import { componentsOf, type PageComponent } from "./components.ts";
import { planAccept } from "./plan.ts";
import {
  type PageProposal,
  type PageProposalLanding,
  type PageProposalRow,
  type PageProposalStatus,
  pageProposalOf,
} from "./types.ts";

/** The store's side: the page, its site's catalog, the page writer and snapshots. */
export interface PageProposalGraph extends CatalogHolder {
  getSite(id: string): Promise<Site | undefined>;
  getPage(id: string): Promise<Page | undefined>;
  updatePage(page: Page, options: NodeWriteOptions): Promise<Page>;
  createSnapshot(siteId: string, input: SnapshotInput): Promise<SnapshotV1>;
  readonly unknownComponents: "keep" | "refuse";
}

/** What accepting the components chosen would make of the page now. */
export interface PageProposalPreview {
  /** Every component of the proposal. */
  components: PageComponent[];
  /** The page as it is. */
  current: Page;
  /** The page with the chosen components applied; absent when none of them can be. */
  proposed?: Page;
  /** Chosen components that apply / no longer apply. */
  applied?: string[];
  stale: string[];
  repairs?: string[];
  /** Why nothing can be accepted as chosen. */
  problem?: string;
}

export interface PageAcceptResult {
  proposal: PageProposal;
  page: Page;
  /** Pending when an overloaded D1 refused it: the decision and the page are stored (#984). */
  snapshot: SnapshotV1 | PendingSnapshot;
}

/** Options of `accept`: the caller's Form scope (`withoutFormWrites`' `forms: "keep"`). */
export type PageAcceptOptions = Pick<NodeWriteOptions, "forms">;

export class PageProposals {
  readonly #sql: SqlDriver;
  readonly #graph: PageProposalGraph;
  readonly #newId: (prefix: string) => string;
  readonly #now: () => string;

  constructor(o: {
    sql: SqlDriver;
    graph: PageProposalGraph;
    newId: (prefix: string) => string;
    now: () => string;
  }) {
    this.#sql = o.sql;
    this.#graph = o.graph;
    this.#newId = o.newId;
    this.#now = o.now;
  }

  /**
   * Files a write of `ops` planned against the page as it is now (they must apply to it, as
   * `patch_draft` checks them): a proposal of its own, or appended to the run's open branch on the
   * page (one per run per page; a new one when there is none or it is full).
   */
  async land(input: {
    siteId: string;
    nodeId: string;
    ops: readonly PatchOp[];
    actor: Actor;
    runId?: string | undefined;
    landing: PageProposalLanding;
  }): Promise<PageProposal> {
    const page = await this.#page(input.siteId, input.nodeId);
    const { catalog, options } = await this.#catalog(input.siteId, input.ops);
    let ops: PatchOp[];
    try {
      ops = patchPage(page, input.ops, catalog, options).ops;
    } catch (e) {
      if (e instanceof SurfacePatchError) throw new ProposalError("invalid", e.message);
      throw e;
    }
    const at = this.#now();
    const patch = {
      id: this.#newId(ID_PREFIX.pagePatch),
      rev: page.rev,
      shape: shapeOf(page),
      ops,
      at,
    };
    const runId = input.landing === "run_branch" ? input.runId : undefined;
    const create = async () => {
      const filed = await insertProposal(this.#sql, {
        id: this.#newId(ID_PREFIX.pageProposal),
        siteId: input.siteId,
        nodeId: input.nodeId,
        baseRev: page.rev,
        patches: [patch],
        actor: input.actor,
        ...(input.runId ? { runId: input.runId } : {}),
        landing: input.landing,
        status: "open",
        createdAt: at,
      });
      if (!filed) throw new ProposalError("not_open", "the proposal's id is taken");
      return filed;
    };
    if (!runId) return create();
    for (let tries = 0; tries < 3; tries++) {
      const open = await openPageBranch(this.#sql, { ...input, runId });
      if (!open) return create();
      const appended = await appendToPageBranch(this.#sql, open, patch);
      if (appended === "full") return create();
      if (appended) return appended;
    }
    throw new ProposalError("not_open", "the run's branch changed while it was being added to");
  }

  async get(id: string): Promise<PageProposal | undefined> {
    const row = await this.#sql.get<PageProposalRow>("SELECT * FROM page_proposals WHERE id = ?", [
      id,
    ]);
    return row ? pageProposalOf(row) : undefined;
  }

  /**
   * A site's page proposals, newest first: open ones only unless `status` says otherwise. With
   * `runId` (a run, or a run and its child runs): those runs' open ones only (`proposal-runs.ts`).
   */
  async list(
    siteId: string,
    query: ProposalListQuery<PageProposalStatus> = {},
  ): Promise<PageProposal[]> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    if (query.runId !== undefined) {
      const runIds = runIdsOf(query.runId, query.status);
      const nodeId = query.nodeId || undefined;
      const table = "page_proposals";
      const rows = await openRowsOfRuns<PageProposalRow>(this.#sql, {
        table,
        siteId,
        runIds,
        nodeId,
        limit,
      });
      return rows.map(pageProposalOf);
    }
    const where = ["site_id = ?"];
    const params: (string | number)[] = [siteId];
    if (query.nodeId) {
      where.push("node_id = ?");
      params.push(query.nodeId);
    }
    if ((query.status ?? "open") !== "all") {
      where.push("status = ?");
      params.push(query.status ?? "open");
    }
    params.push(limit);
    const rows = await this.#sql.all<PageProposalRow>(
      `SELECT * FROM page_proposals WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`,
      params,
    );
    return rows.map(pageProposalOf);
  }

  /** What accepting `componentIds` (default: all) would make of the page now. */
  async preview(p: PageProposal, componentIds?: readonly string[]): Promise<PageProposalPreview> {
    const components = componentsOf(p.patches);
    const chosen = checkChosen(components, componentIds);
    const current = await this.#page(p.siteId, p.nodeId);
    const { catalog, options } = await this.#catalog(p.siteId, allOps(p));
    const plan = planAccept({ patches: p.patches, current, catalog, options, chosen });
    if (!plan.ok) return { components, current, stale: plan.stale, problem: plan.message };
    const { page: proposed, applied, stale, repairs } = plan;
    return { components, current, proposed, applied, stale, repairs };
  }

  /**
   * Applies the components chosen (default: all) onto the page as it is now, the agent as the
   * writer; `partial` unless every component of the proposal applied. Throws `ProposalError`
   * (`stale` when none applies, `invalid` when they do not check together, `proposal_decided`
   * when someone else decided it first) and the page writer's refusals (`ConflictError` when the
   * page changed while accepting); the proposal then stays as it was.
   *
   * #626: the page write is guarded on the proposal still being `open` in its own statement, and
   * the decision follows in the same `batch()`, anchored on the page's new hash (hard rule 4): a
   * decision that lost the race applies nothing, never a decided proposal's components.
   */
  async accept(
    id: string,
    by: Actor,
    componentIds?: readonly string[],
    options: PageAcceptOptions = {},
  ): Promise<PageAcceptResult> {
    const p = await this.#open(id);
    let written: { decided: PageProposal; page: Page };
    try {
      written = await this.#apply(p, by, componentIds, options);
    } catch (e) {
      throw await this.#decidedMeanwhile(id, e);
    }
    const { decided, page } = written;
    const snapshot = await snapshotOrPending(() =>
      this.#graph.createSnapshot(p.siteId, {
        actor: by,
        reason: "agentMutation",
        label: `Page proposal from ${p.actor.name ?? p.actor.id}, ${decided.status}`.slice(0, 200),
        metadata: { "cloudhal.pageProposal": p.id },
      }),
    );
    return { proposal: decided, page, snapshot };
  }

  /** The plan and its one page write, the decision in its batch; guarded on `p` being open. */
  async #apply(
    p: PageProposal,
    by: Actor,
    componentIds: readonly string[] | undefined,
    options: PageAcceptOptions,
  ): Promise<{ decided: PageProposal; page: Page }> {
    const components = componentsOf(p.patches);
    const chosen = checkChosen(components, componentIds);
    const current = await this.#page(p.siteId, p.nodeId);
    const { catalog, options: patch } = await this.#catalog(p.siteId, allOps(p));
    const plan = planAccept({ patches: p.patches, current, catalog, options: patch, chosen });
    if (!plan.ok) throw new ProposalError(plan.code, plan.message);
    const all = plan.applied.length === components.length;
    const decided: PageProposal = {
      ...p,
      status: all ? "accepted" : "partial",
      decidedBy: by,
      decidedAt: this.#now(),
      accepted: plan.applied,
      ...(plan.stale.length ? { stale: plan.stale } : {}),
      resultRev: current.rev + 1,
    };
    const page = await this.#graph.updatePage(plan.page, {
      ...options,
      writer: { actor: p.actor, via: "proposal" },
      guard: stillOpen(p.id),
      anchored: (hash) => [decision(decided, { pageId: p.nodeId, hash })],
    });
    const stored = await this.get(p.id);
    if (stored?.decidedAt !== decided.decidedAt || stored?.status !== decided.status)
      throw decidedError(p.id);
    return { decided, page };
  }

  async reject(id: string, by: Actor): Promise<PageProposal> {
    const p = await this.#open(id);
    const decided: PageProposal = {
      ...p,
      status: "rejected",
      decidedBy: by,
      decidedAt: this.#now(),
    };
    const { sql, params } = decision(decided);
    const r = await this.#sql.run(sql, params);
    if (r.changes !== 1) throw decidedError(id);
    return decided;
  }

  /** A decision only an open proposal takes; a decided one answers `proposal_decided`. */
  async #open(id: string): Promise<PageProposal> {
    const p = await this.get(id);
    if (!p) throw new NotFoundError("pageProposal", id);
    if (p.status !== "open")
      throw new ProposalError("proposal_decided", `page proposal ${id} is already ${p.status}`);
    return p;
  }

  /**
   * An accept that failed: `proposal_decided` when the proposal is no longer open (someone else
   * decided it while this one planned or wrote, which is why the plan or the page's CAS failed),
   * else the failure itself.
   */
  async #decidedMeanwhile(id: string, e: unknown): Promise<unknown> {
    if (e instanceof ProposalError && e.code === "proposal_decided") return e;
    const now = await this.get(id).catch(() => undefined);
    return now && now.status !== "open" ? decidedError(id) : e;
  }

  async #page(siteId: string, pageId: string): Promise<Page> {
    const page = await this.#graph.getPage(pageId);
    if (!page || page.siteId !== siteId) throw new NotFoundError("page", pageId);
    return page;
  }

  /** The site's catalog for these ops, as `patch_draft` reads it. */
  async #catalog(
    siteId: string,
    ops: readonly PatchOp[],
  ): Promise<{ catalog: ReturnType<typeof catalogOfSite>; options: PatchOptions }> {
    const site = await this.#graph.getSite(siteId);
    if (!site) throw new NotFoundError("site", siteId);
    const names = namesIn(ops.map((op) => op.value));
    const resolved = await siteCatalogOf(this.#graph, siteId, names.length ? { names } : {});
    return {
      catalog: catalogOfSite(site.theme.name, resolved),
      options: {
        keepUnknown: this.#graph.unknownComponents === "keep",
        keepUnknownBlocks: resolved.unconfirmed === true,
      },
    };
  }
}

const allOps = (p: PageProposal): PatchOp[] => p.patches.flatMap((x) => x.ops);

/** The ids asked for, each one of the proposal's; `undefined` for all. */
function checkChosen(
  components: readonly PageComponent[],
  ids: readonly string[] | undefined,
): string[] | undefined {
  if (ids === undefined) return undefined;
  const known = new Set(components.map((c) => c.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (ids.length === 0 || unknown.length > 0)
    throw new ProposalError(
      "invalid",
      `choose components by the ids the proposal lists${unknown.length ? ` (not ${unknown.slice(0, 5).join(", ")})` : ""}`,
    );
  return [...new Set(ids)];
}

const decidedError = (id: string) =>
  new ProposalError("proposal_decided", `page proposal ${id} was decided by someone else just now`);

/** The page write's own guard (`NodeWriteOptions.guard`): the proposal is still open. */
const stillOpen = (id: string) => ({
  sql: "EXISTS (SELECT 1 FROM page_proposals WHERE id = ? AND status = 'open')",
  params: [id],
});

/**
 * The decision's `UPDATE`, only while the proposal is open; with `anchor`, only once the page has
 * the hash the accepting write gave it (in that write's batch).
 */
function decision(p: PageProposal, anchor?: { pageId: string; hash: string }): SqlStatement {
  const params: (string | number | null)[] = [
    p.status,
    JSON.stringify(p.decidedBy),
    p.decidedAt ?? null,
    p.accepted ? JSON.stringify(p.accepted) : null,
    p.stale ? JSON.stringify(p.stale) : null,
    p.resultRev ?? null,
    p.id,
  ];
  const anchored = anchor ? " AND EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)" : "";
  return {
    sql: `UPDATE page_proposals SET status = ?, decided_by = ?, decided_at = ?, accepted = ?, stale = ?, result_rev = ?
       WHERE id = ? AND status = 'open'${anchored}`,
    params: anchor ? [...params, anchor.pageId, anchor.hash] : params,
  };
}
