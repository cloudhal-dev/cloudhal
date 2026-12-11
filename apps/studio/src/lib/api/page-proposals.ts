/**
 * RFC-0058 §6's page proposals (phase C3, `packages/api/src/routes/page-proposals.ts`): an agent's
 * `patch_draft` a live room filed for a person instead of applying it, because a person was in the
 * way (`proposal`) or the run was big (`run_branch`). Accepted per component: the ids are the
 * proposal's own (`c:<sectionId>/<componentId>`, `s:<sectionId>`, `p:title|seo|sections`).
 */
import type { Actor, Page, Snapshot } from "@cloudhal/core-contracts";
import type { RunScope } from "./history.ts";
import { json, query, request } from "./http.ts";

export type PageProposalStatus = "open" | "accepted" | "partial" | "rejected";

/** `@cloudhal/core-ts` `PageProposal`, without the stored ops Studio does not read. */
export interface PageProposal {
  id: string;
  siteId: string;
  nodeId: string;
  baseRev: number;
  actor: Actor;
  runId?: string;
  landing: "proposal" | "run_branch";
  status: PageProposalStatus;
  createdAt: string;
  decidedBy?: Actor;
  decidedAt?: string;
  accepted?: string[];
  stale?: string[];
  resultRev?: number;
}

/** One component a proposal changes (`@cloudhal/core-ts` `PageComponent`). */
export interface PageComponent {
  id: string;
  kind: "component" | "section" | "page";
  sectionId?: string;
  componentId?: string;
  /** For `page`: `title`, `seo` or `sections`. */
  field?: string;
  ops: number;
}

/** `GET …/page-proposals`: an open one says what no longer applies, or why nothing does. */
export interface PageProposalItem {
  proposal: PageProposal;
  components: PageComponent[];
  stale?: string[];
  problem?: string;
}

/** `POST …/:id/preview`: the page with the chosen components applied, or why it can't be. */
export interface PageProposalPreview {
  components: PageComponent[];
  applied?: string[];
  stale: string[];
  repairs?: string[];
  page?: Page;
  problem?: string;
}

const base = (siteId: string) => `/api/sites/${siteId}/page-proposals`;
const one = (siteId: string, id: string) => `${base(siteId)}/${encodeURIComponent(id)}`;
/** The chosen components, or none for all of them. */
const chosen = (components?: readonly string[]) =>
  json(components ? { components: [...components] } : {});

export const pageProposalsApi = {
  /** A page's open proposals (or a run's, its child runs' included), newest first. */
  list: (siteId: string, nodeId?: string, filter: { runId?: string } = {}) =>
    request<{ items: PageProposalItem[] }>(
      `${base(siteId)}${query({ nodeId, runId: filter.runId })}`,
    ).then((r) => r.items),
  /** RFC-0058 E7: a run's open page proposals, its child runs' included, and the runs covered. */
  byRun: (siteId: string, runId: string, nodeId?: string) =>
    request<{ items: PageProposalItem[]; runs: RunScope }>(
      `${base(siteId)}${query({ runId, nodeId })}`,
    ),
  /** What accepting `components` (default: all) would make of the page now. */
  preview: (siteId: string, id: string, components?: readonly string[]) =>
    request<PageProposalPreview>(`${one(siteId, id)}/preview`, {
      method: "POST",
      ...chosen(components),
    }),
  /** Applies `components` (default: all); the rest of the proposal is left out. */
  accept: (siteId: string, id: string, components?: readonly string[]) =>
    request<{ proposal: PageProposal; page: Page; snapshot: Snapshot }>(
      `${one(siteId, id)}/accept`,
      { method: "POST", ...chosen(components) },
    ),
  reject: (siteId: string, id: string) =>
    request<{ proposal: PageProposal }>(`${one(siteId, id)}/reject`, {
      method: "POST",
      ...json({}),
    }),
};
