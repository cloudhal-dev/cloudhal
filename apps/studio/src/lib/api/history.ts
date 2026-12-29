/** Snapshots, publishing and body proposals. */
import type { Actor, NodeRef, Site, Snapshot } from "@cloudhal/core-contracts";
import type { BodyDiff } from "@cloudhal/core-ts/body-blocks";
import type { MenuDiffSummary } from "../menus.ts";
import type { Approval } from "./approvals.ts";
import { json, query, request } from "./http.ts";

export interface SnapshotDiff {
  added: NodeRef[];
  removed: NodeRef[];
  changed: Array<{ before: NodeRef; after: NodeRef }>;
  /**
   * Who made each change (core-ts `DiffAuthor`): the last author, null when not recorded, and how
   * many others there were. Absent when the first snapshot is not a recent one before the second.
   */
  authors?: Array<{ id: string; author: Actor | null; others?: number }>;
  /** With `?assignments=1`: how each added or changed entry's term assignments moved. */
  assignments?: AssignmentDelta[];
  /** With `?menus=1`: what changed in each menu (RFC-0003). */
  menus?: MenuDiffSummary[];
}

/** One entry's term changes in one taxonomy between two snapshots (packages/api snapshots route). */
export interface AssignmentDelta {
  entryId: string;
  taxonomy: string;
  added: string[];
  removed: string[];
  /** Present when the primary term changed; `null` = none. */
  primary?: { from: string | null; to: string | null };
}

/** RFC-0014 body proposals (`@cloudhal/core-ts` `BodyProposal`), as Studio lists them. */
export interface BodyProposal {
  id: string;
  siteId: string;
  nodeId: string;
  sectionId?: string;
  baseRev: number;
  ops: unknown[];
  actor: Actor;
  note?: string;
  status: "open" | "accepted" | "partial" | "rejected" | "stale";
  createdAt: string;
  decidedBy?: Actor;
  decidedAt?: string;
  /**
   * RFC-0058 §6: the run whose write a live room filed as this proposal, and how (`proposal`: one
   * write a person was in the way of; `run_branch`: the run's branch on this body).
   */
  runId?: string;
  landing?: "proposal" | "run_branch";
}

/**
 * RFC-0058 E7: the runs a `runId` listing covered: the run and its child runs, breadth first, at
 * most 4 levels down and 200 runs (`truncated` when more were left out).
 */
export interface RunScope {
  ids: string[];
  truncated: boolean;
}

/**
 * RFC-0058 E7 (`@cloudhal/core-ts` `ProposalBlockGroup`): the operations of a body proposal on one
 * block, or one insert, applied alone to the body as it is now.
 */
export interface ProposalBlockGroup {
  kind: "block" | "insert";
  /** `block`: the block the operations change, move or delete. */
  block?: string;
  /** `insert`: the block the new ones follow (null: the start); `block`: where it moves to. */
  follows?: string | null;
  /** Indexes of the proposal's operations, for `accept`'s `ops`. */
  ops: number[];
  /** The block's markdown now; absent for an insert and for a block that is gone. */
  now?: string;
  /** Its markdown after the group (an insert: what it inserts). */
  after?: string;
  deleted?: true;
  /** Why the group no longer applies: its block changed or is gone, or it would not read as written. */
  problem?: { reason: "changed" | "gone" | "invalid"; message: string };
}

/** `GET …/proposals/:id/blocks`: a page of groups. */
export interface ProposalBlocks {
  groups: ProposalBlockGroup[];
  total: number;
  nextOffset?: number;
  /** The body is gone or takes no proposals. */
  problem?: string;
}

/** `GET …/proposals`: open ones carry what accepting would change now, or why it can't. */
/** One operation of a proposal as it reads against the body now (`@cloudhal/core-ts`). */
export interface ProposalStep {
  op: "replace" | "replaceText" | "insert" | "move" | "delete";
  before?: string;
  after?: string;
}

export interface ProposalItem {
  proposal: BodyProposal;
  /** Open proposals: each operation, to accept some of them. */
  steps?: ProposalStep[];
  diff?: BodyDiff;
  problem?: string;
}

/**
 * RFC-0058 E10 (`GET …/proposals/runs`): a run whose open proposals wait for a person, its child
 * runs' grouped under it (`runId` is the run whose review covers them).
 */
export interface RunToReview {
  runId: string;
  /** As the server's run store has the run, when it knows it. */
  kind?: string;
  label?: string;
  state?: string;
  startedAt?: string;
  endedAt?: string;
  /** The agent that filed the newest open proposal. */
  agent: Actor;
  agents: number;
  /** Runs of the group that filed open proposals. */
  runs: number;
  proposals: number;
  /** Articles and pages changed. */
  nodes: number;
  newestAt: string;
}

/** `GET …/proposals/runs`: the site's live level says whether the review is on. */
export interface RunsToReview {
  level: string;
  items: RunToReview[];
  /** Every run to review within the server's bounds. */
  total: number;
  /** A bound left some out. */
  truncated: boolean;
  nextCursor?: string;
}

/** Normalises a publish answer: the site (200/201), or a `role` request (202, RFC-0005 §6). */
export function publishResultOf(
  body: Site | RoleRequest | ({ snapshot: Snapshot; site: Site } & Partial<RoleRequest>),
): PublishResult {
  if ("request" in body && body.request) {
    const snapshot = "snapshot" in body ? body.snapshot : undefined;
    return { kind: "requested", request: body.request, reason: body.reason ?? "", snapshot };
  }
  if ("snapshot" in body && "site" in body && body.site)
    return { kind: "published", site: body.site, snapshot: body.snapshot };
  return { kind: "published", site: body as Site };
}

/** A person's publish their role cannot make alone became a request (HTTP 202, cause `role`). */
export interface RoleRequest {
  request: Approval;
  /** The server's reason (English), e.g. "it includes 2 published article(s) by someone else". */
  reason: string;
}

/** What a publish did: went live, or became a request an Editor decides. */
export type PublishResult =
  | { kind: "published"; site: Site; snapshot?: Snapshot | undefined }
  | ({ kind: "requested"; snapshot?: Snapshot | undefined } & RoleRequest);

/** `GET /snapshots/:id/refs` (RFC-0059 §5.2): refs sorted by id within the page. */
export interface SnapshotRefPage {
  refs: NodeRef[];
  /** Absent on the last page. */
  cursor?: string;
}

export const historyApi = {
  proposals: {
    /** Open proposals on one article or page (or of a run, its child runs' included), newest first. */
    list: (siteId: string, nodeId?: string, filter: { runId?: string } = {}) =>
      request<{ items: ProposalItem[] }>(
        `/api/sites/${siteId}/proposals${query({ nodeId, runId: filter.runId })}`,
      ).then((r) => r.items),
    /** RFC-0058 E7: a run's open proposals, its child runs' included, and the runs covered. */
    byRun: (siteId: string, runId: string, nodeId?: string) =>
      request<{ items: ProposalItem[]; runs: RunScope }>(
        `/api/sites/${siteId}/proposals${query({ runId, nodeId })}`,
      ),
    /** RFC-0058 E10: the runs to review, newest first, a page at a time. */
    runs: (siteId: string, page: { limit?: number; cursor?: string } = {}) =>
      request<RunsToReview>(`/api/sites/${siteId}/proposals/runs${query(page)}`),
    /** RFC-0058 E7: a proposal's operations per block, a page at a time. */
    blocks: (siteId: string, id: string, page: { offset?: number; limit?: number } = {}) =>
      request<ProposalBlocks>(
        `/api/sites/${siteId}/proposals/${encodeURIComponent(id)}/blocks${query(page)}`,
      ),
    /** What accepting only the operations `ops` would change now. */
    preview: (siteId: string, id: string, ops: number[]) =>
      request<{ diff?: BodyDiff; problem?: string }>(
        `/api/sites/${siteId}/proposals/${encodeURIComponent(id)}/preview`,
        { method: "POST", ...json({ ops }) },
      ),
    /** Applies it (or the operations `ops`); 409 `stale` when the text changed since. */
    accept: (siteId: string, id: string, ops?: number[]) =>
      request<{ proposal: BodyProposal }>(
        `/api/sites/${siteId}/proposals/${encodeURIComponent(id)}/accept`,
        { method: "POST", ...json(ops ? { ops } : {}) },
      ),
    reject: (siteId: string, id: string) =>
      request<{ proposal: BodyProposal }>(
        `/api/sites/${siteId}/proposals/${encodeURIComponent(id)}/reject`,
        { method: "POST", ...json({}) },
      ),
  },
  snapshots: {
    /** Headers, newest first: the server's 50, or up to `limit` (500 at most). */
    list: (siteId: string, limit?: number) =>
      request<Snapshot[]>(`/api/sites/${siteId}/snapshots${query({ limit })}`),
    /** One page or article as a snapshot holds it (drafts included; `content:read`). */
    node: <T>(siteId: string, snapshotId: string, nodeId: string) =>
      request<T>(
        `/api/sites/${siteId}/snapshots/${encodeURIComponent(snapshotId)}/nodes/${encodeURIComponent(nodeId)}`,
      ),
    /**
     * With `publish: true` an Author whose change set is not all their own gets 202 with a `role`
     * request instead (see `publishResultOf`); a Contributor gets 403 `missing_scope`.
     */
    create: (siteId: string, input: { label?: string; publish?: boolean }) =>
      request<{ snapshot: Snapshot; site: Site } & Partial<RoleRequest>>(
        `/api/sites/${siteId}/snapshots`,
        { method: "POST", ...json(input) },
      ),
    /** Live at once, or (202) a request an Editor decides (RFC-0005 §6). */
    publish: (siteId: string, snapshotId: string) =>
      request<Site | RoleRequest>(`/api/sites/${siteId}/snapshots/${snapshotId}/publish`, {
        method: "POST",
      }).then((r): PublishResult => publishResultOf(r)),
    /**
     * A folded snapshot is refused (409 `snapshot_squashed`) until `confirmSquashedInto` names the
     * one it went into, which is where the rollback then goes (RFC-0059 §4.4).
     */
    rollback: (siteId: string, snapshotId: string, confirmSquashedInto?: string) =>
      request<{ site: Site; snapshot: Snapshot }>(
        `/api/sites/${siteId}/snapshots/${snapshotId}/rollback`,
        { method: "POST", ...(confirmSquashedInto ? json({ confirmSquashedInto }) : {}) },
      ),
    /** A v2 header once the snapshot has a tree, else v1 with its `nodes` (RFC-0059 §5.2). */
    get: (siteId: string, id: string) => request<Snapshot>(`/api/sites/${siteId}/snapshots/${id}`),
    /** One page of the snapshot's refs, by bucket; pass the answer's `cursor` for the next. */
    refs: (
      siteId: string,
      id: string,
      options: { cursor?: string; kind?: NodeRef["kind"][] } = {},
    ) =>
      request<SnapshotRefPage>(
        `/api/sites/${siteId}/snapshots/${encodeURIComponent(id)}/refs${query({
          cursor: options.cursor,
          kind: options.kind?.length ? options.kind.join(",") : undefined,
        })}`,
      ),
    /** What changed going from snapshot `from` to snapshot `to` (+ term assignment deltas). */
    diff: (
      siteId: string,
      from: string,
      to: string,
      options: { assignments?: boolean; menus?: boolean } = {},
    ) =>
      request<SnapshotDiff>(
        `/api/sites/${siteId}/snapshots/${from}/diff/${to}${query({
          assignments: options.assignments ? 1 : undefined,
          menus: options.menus ? 1 : undefined,
        })}`,
      ),
  },
};
