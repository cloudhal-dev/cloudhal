/**
 * Page proposals (RFC-0058 §6, phase C3): `patch_draft` writes a live room filed instead of
 * applying them, because a person was in the way or the run was big (its branch on the page), for
 * people to accept per component or reject. Accepting applies the chosen components onto the page
 * as it is now (rebased by id), as one ordinary page write with the agent as the writer (`via:
 * "proposal"`), and snapshots; components that no longer apply are reported (`stale`), not a
 * reason to refuse the rest. Deciding needs full `content:write` (as body proposals on pages);
 * a Form the proposal adds or changes needs `forms:write` (RFC-0053 §6). Decisions are audited as
 * `patch_draft` rows by the person, naming the proposal and its agent.
 *
 * - `GET /?status&nodeId&runId` → `{ items: PageProposalItem[], runs? }`: with `runId` (RFC-0058
 *   E7), the open proposals of that run and its child runs (`run-scope.ts`), and `runs: {ids,
 *   truncated}` the runs covered; another `status` with it is 400
 * - `GET /:proposalId` → `{ proposal, components }`
 * - `POST /:proposalId/preview` `{ components?: string[] }` → `{ components, applied, stale,
 *   repairs, page } | { components, stale, problem }`
 * - `POST /:proposalId/accept` `{ components?: string[] }` → `{ proposal, page, snapshot }`
 * - `POST /:proposalId/reject` → `{ proposal }`
 *
 * Component ids are the proposal's own (`c:<sectionId>/<componentId>`, `s:<sectionId>`,
 * `p:title` …, core-ts `page-proposals/components.ts`).
 */
import { holds } from "@cloudhal/agent-runtime";
import {
  componentsOf,
  type PageComponent,
  type PageProposal,
  type PageProposalStatus,
  ProposalError,
} from "@cloudhal/core-ts";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, notFound } from "../errors.ts";
import { API_ACTOR } from "../governance.ts";
import { param } from "../params.ts";
import { runScopeOf } from "../run-scope.ts";

/** One page proposal as Studio lists it: its components, and for an open one what still applies. */
export interface PageProposalItem {
  proposal: PageProposal;
  components: PageComponent[];
  /** Open proposals: the components that no longer apply to the page as it is now. */
  stale?: string[];
  /** Open proposals none of whose components can be accepted now. */
  problem?: string;
}

const STATUSES = new Set<PageProposalStatus | "all">([
  "open",
  "accepted",
  "partial",
  "rejected",
  "all",
]);

async function load(c: Context<Env>): Promise<PageProposal> {
  const proposal = await c.get("store").pageProposals.get(param(c, "proposalId"));
  if (!proposal || proposal.siteId !== param(c, "siteId")) throw notFound("proposal not found");
  return proposal;
}

/** The component ids a request body chose, if any. */
async function chosen(c: Context<Env>): Promise<string[] | undefined> {
  const body = (await c.req.json().catch(() => ({}))) as { components?: unknown };
  if (body.components === undefined) return undefined;
  if (
    !Array.isArray(body.components) ||
    body.components.length > 500 ||
    !body.components.every((id) => typeof id === "string" && id.length <= 300)
  )
    throw apiError(400, "invalid", "components: the ids of the components to accept");
  return body.components as string[];
}

/** An audit row for a decision: the person decided, the proposal and its agent named. */
async function audit(
  c: Context<Env>,
  proposal: PageProposal,
  decision: "accepted" | "partial" | "rejected",
  components?: string[],
) {
  await c.get("audit")?.record({
    at: new Date().toISOString(),
    actor: c.get("actor") ?? API_ACTOR,
    siteId: proposal.siteId,
    tool: "patch_draft",
    decision: decision === "rejected" ? "deny" : "allow",
    outcome: "ok",
    reason: `${decision} page proposal ${proposal.id} from ${proposal.actor.name ?? proposal.actor.id}`,
    node: { kind: "page", id: proposal.nodeId },
    input: {
      proposalId: proposal.id,
      pageId: proposal.nodeId,
      ...(components ? { components } : {}),
    },
  });
}

function proposalError(e: unknown): never {
  if (e instanceof ProposalError)
    throw apiError(e.code === "invalid" ? 400 : 409, e.code, e.message);
  throw e;
}

/** `/api/sites/:siteId/page-proposals`. */
export const pageProposals: Hono<Env> = new Hono<Env>()
  .get("/", async (c) => {
    const store = c.get("store");
    const status = (c.req.query("status") ?? "open") as PageProposalStatus | "all";
    if (!STATUSES.has(status)) throw apiError(400, "invalid", `unknown status ${status}`);
    const nodeId = c.req.query("nodeId") || undefined;
    const runs = await runScopeOf(c);
    const list = await store.pageProposals.list(param(c, "siteId"), {
      ...(nodeId ? { nodeId } : {}),
      ...(runs ? { runId: runs.ids } : { status }),
    });
    const items: PageProposalItem[] = await Promise.all(
      list.map(async (proposal) => {
        const components = componentsOf(proposal.patches);
        if (proposal.status !== "open") return { proposal, components };
        try {
          const preview = await store.pageProposals.preview(proposal);
          return {
            proposal,
            components,
            ...(preview.stale.length ? { stale: preview.stale } : {}),
            ...(preview.problem ? { problem: preview.problem } : {}),
          };
        } catch (e) {
          // The page is gone: nothing to accept.
          return { proposal, components, problem: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
    return c.json({ items, ...(runs ? { runs } : {}) });
  })
  .get("/:proposalId", async (c) => {
    const proposal = await load(c);
    return c.json({ proposal, components: componentsOf(proposal.patches) });
  })
  .post("/:proposalId/preview", async (c) => {
    const proposal = await load(c);
    const ids = await chosen(c);
    try {
      const preview = await c.get("store").pageProposals.preview(proposal, ids);
      const { components, stale } = preview;
      return c.json(
        preview.proposed !== undefined
          ? {
              components,
              applied: preview.applied,
              stale,
              repairs: preview.repairs,
              page: preview.proposed,
            }
          : { components, stale, problem: preview.problem },
      );
    } catch (e) {
      proposalError(e);
    }
  })
  .post("/:proposalId/accept", async (c) => {
    const proposal = await load(c);
    const ids = await chosen(c);
    const principal = c.get("principal");
    // RFC-0053 §6: the store's Form check, for a person without `forms:write`.
    const forms = principal && !holds(principal.scopes, "forms:write") ? "keep" : undefined;
    try {
      const store = c.get("store");
      const result = await store.pageProposals.accept(
        proposal.id,
        c.get("actor") ?? API_ACTOR,
        ids,
        forms ? { forms } : {},
      );
      await audit(c, proposal, result.proposal.status === "partial" ? "partial" : "accepted", [
        ...(result.proposal.accepted ?? []),
      ]);
      // RFC-0059 §5.2: the snapshot as the API serves it, a v2 header once it has a tree.
      const { id } = result.snapshot;
      const snapshot = (id && (await store.snapshotRefs.served(id))) || result.snapshot;
      return c.json({ ...result, snapshot });
    } catch (e) {
      proposalError(e);
    }
  })
  .post("/:proposalId/reject", async (c) => {
    const proposal = await load(c);
    try {
      const decided = await c
        .get("store")
        .pageProposals.reject(proposal.id, c.get("actor") ?? API_ACTOR);
      await audit(c, proposal, "rejected");
      return c.json({ proposal: decided });
    } catch (e) {
      proposalError(e);
    }
  });
