/**
 * The run review's pages (RFC-0058 E9, DESIGN.md §2as): the run's open page proposals (`byRun`,
 * the run and its child runs, E7), each page as stored, what accepting all of each proposal makes
 * of it now (`POST …/preview`: its marks, `proposalMarks`), and the person's choices
 * (`lib/run-review-pages.ts`). The review's one Apply (`useRunReview`) asks this hook whether a
 * proposal grew since the screen showed it, then decides each proposal once: one `accept
 * {components}` or one `reject`, reported per page.
 *
 * A person without `forms:write` (`/api/me`'s scopes) cannot accept a part that adds or changes a
 * Form (403 `missing_scope`), so those parts are kept: never ticked, named, rejected with the rest.
 */
import type { Page } from "@cloudhal/core-contracts";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type PageProposalItem, type PageProposalPreview } from "../../lib/api.ts";
import { proposalMarks } from "../../lib/page-proposal-marks.ts";
import { holds } from "../../lib/roles.ts";
import type { BranchChoice } from "../../lib/run-review.ts";
import {
  choosePageAll,
  choosePageOne,
  formParts,
  mergePageChoice,
  pageDecisionOf,
  pageSignature,
  type ReviewPart,
  reviewParts,
} from "../../lib/run-review-pages.ts";
import { useMe } from "../useMe.ts";
import { REVIEW_REFRESH_MS, type ReviewResult } from "./useRunReview.ts";

/** One page's proposal as the screen shows it. */
export interface ReviewPage {
  item: PageProposalItem;
  /** The page as stored; `undefined` while it loads. */
  page: Page | undefined;
  /** What accepting all of it makes of the page now. */
  preview: PageProposalPreview | undefined;
  /** Its parts; `undefined` until the page and the preview are read. */
  parts: ReviewPart[] | undefined;
  failed: unknown;
  choice: BranchChoice | undefined;
}

export type PartChange =
  | { kind: "all"; on: boolean }
  | { kind: "one"; part: ReviewPart; on: boolean };

const openPages = (items: readonly PageProposalItem[]) =>
  items.filter((i) => i.proposal.status === "open");

/** The review's side of one Apply: growth, then the decisions. */
export interface PageApply {
  /** Reads the run's pages again; true when a proposal changed shape since the screen read it. */
  grew: () => Promise<boolean>;
  /** Decides every page whose parts are read, in turn. */
  decide: () => Promise<ReviewResult[]>;
  /** Reads the run's pages (and the pages themselves) again. */
  settle: () => Promise<void>;
}

export function usePageReview(siteId: string, runId: string, enabled: boolean) {
  const qc = useQueryClient();
  const runKey = useMemo(() => ["run-review-pages", siteId, runId], [siteId, runId]);
  const run = useQuery({
    queryKey: runKey,
    queryFn: () => api.pageProposals.byRun(siteId, runId),
    enabled,
    refetchInterval: REVIEW_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const items = useMemo(() => openPages(run.data?.items ?? []), [run.data]);
  const nodeIds = useMemo(() => [...new Set(items.map((i) => i.proposal.nodeId))], [items]);
  const pages = useQueries({
    queries: nodeIds.map((id) => ({
      queryKey: ["run-review-page", siteId, id],
      queryFn: () => api.pages.get(siteId, id),
      enabled,
    })),
  });
  const pageOf = (nodeId: string) => pages[nodeIds.indexOf(nodeId)];
  const previews = useQueries({
    queries: items.map((i) => ({
      // The shape and the page's rev are in the key: a grown proposal or a changed page reads again.
      queryKey: [
        "run-review-page-preview",
        siteId,
        i.proposal.id,
        pageSignature(i),
        pageOf(i.proposal.nodeId)?.data?.rev,
      ],
      queryFn: () => api.pageProposals.preview(siteId, i.proposal.id),
      enabled: enabled && i.problem === undefined && pageOf(i.proposal.nodeId)?.data !== undefined,
    })),
  });
  const scopes = useMe().data?.scopes;
  // Gating is cosmetic: unknown scopes read as allowed; the server decides.
  const keepsForms = scopes !== undefined && !holds(scopes, "forms:write");

  const reads = [...pages, ...previews].map((q) => `${q.dataUpdatedAt}:${q.status}`).join(" ");
  const shown = useMemo(
    () =>
      items.map((item, i) => {
        const page = pageOf(item.proposal.nodeId);
        const preview = previews[i];
        const settled = item.problem !== undefined || preview?.status !== "pending";
        const parts =
          page?.data && settled
            ? reviewParts(
                proposalMarks({
                  proposalId: item.proposal.id,
                  components: item.components,
                  current: page.data,
                  preview: preview?.data,
                  ...(item.stale ? { stale: item.stale } : {}),
                  problem: item.problem,
                }),
                keepsForms ? formParts(item.components, page.data, preview?.data?.page) : undefined,
              )
            : undefined;
        return {
          item,
          page: page?.data,
          preview: preview?.data,
          parts,
          failed: page?.error ?? null,
        };
      }),
    [items, reads, keepsForms],
  );

  const [choices, setChoices] = useState<Record<string, BranchChoice>>({});
  // Parts read for the first time, or again after the proposal grew, merge into the choice.
  useEffect(() => {
    setChoices((prev) => {
      let next = prev;
      for (const s of shown) {
        if (!s.parts) continue;
        const id = s.item.proposal.id;
        const merged = mergePageChoice(prev[id], s.parts);
        if (merged !== prev[id]) next = { ...next, [id]: merged };
      }
      return next;
    });
  }, [shown]);

  const reviewPages: ReviewPage[] = shown.map((s) => ({
    ...s,
    choice: choices[s.item.proposal.id],
  }));

  const choose = useCallback(
    (proposalId: string, parts: readonly ReviewPart[], change: PartChange) =>
      setChoices((prev) => ({
        ...prev,
        [proposalId]:
          change.kind === "all"
            ? choosePageAll(prev[proposalId], parts, change.on)
            : choosePageOne(prev[proposalId], change.part, change.on),
      })),
    [],
  );

  const apply: PageApply = {
    grew: async () => {
      // Pages never read (the list failed): nothing of them was shown, nothing is decided.
      if (!run.data) return false;
      const fresh = await api.pageProposals.byRun(siteId, runId);
      const before = new Map(items.map((i) => [i.proposal.id, pageSignature(i)]));
      // A proposal the screen has not shown counts too, as a new body branch does.
      const grew = openPages(fresh.items).some(
        (i) => before.get(i.proposal.id) !== pageSignature(i),
      );
      if (grew) qc.setQueryData(runKey, fresh);
      return grew;
    },
    decide: async () => {
      const decided: ReviewResult[] = [];
      // A page whose parts are not read is left open: nothing about it was shown.
      for (const p of reviewPages) if (p.parts) decided.push(await decidePage(siteId, p));
      return decided;
    },
    settle: async () => {
      await qc.invalidateQueries({ queryKey: runKey });
      for (const id of nodeIds)
        await qc.invalidateQueries({ queryKey: ["run-review-page", siteId, id] });
    },
  };

  const loading = run.isPending || reviewPages.some((p) => !p.parts && !p.failed);
  return { run, pages: reviewPages, choose, apply, loading };
}

/** Decides one page proposal as its choice says, and how that ended. */
async function decidePage(siteId: string, p: ReviewPage): Promise<ReviewResult> {
  const { proposal } = p.item;
  const base = {
    proposalId: proposal.id,
    nodeId: proposal.nodeId,
    title: p.page?.title,
    kind: "page" as const,
  };
  const decision = pageDecisionOf(p.parts ?? [], p.choice);
  try {
    if (decision.kind === "reject") {
      await api.pageProposals.reject(siteId, proposal.id);
      return { ...base, outcome: "rejected" };
    }
    const done = await api.pageProposals.accept(siteId, proposal.id, decision.components);
    return { ...base, outcome: done.proposal.status === "partial" ? "partial" : "accepted" };
  } catch (error) {
    return { ...base, outcome: "failed", error };
  }
}
