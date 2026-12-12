/**
 * The run review's data (RFC-0058 E8, DESIGN.md §2as): the run's open body branches (`byRun`,
 * the run and its child runs, E7), each branch's block groups read page by page, its article, and
 * the person's choices (`lib/run-review.ts`). Applying decides every branch once, in turn: one
 * `accept {ops}` or one `reject` each, reported per article.
 *
 * The run is read again every 20 s and when the window gets focus (filing a branch sends people
 * no frame), and after a decision that met a branch already decided, stale or moved on (409). A
 * branch that grew is read again under a new key (its operation count), and its new groups come
 * in ticked; Apply first reads the run once more and stops, saying so, when any branch grew since
 * the screen showed it, so nothing is accepted or rejected unseen.
 *
 * Pages' rich-text branches (`sectionId`) are left out here. A run's page proposals are E9's
 * (`usePageReview`): Apply takes their side as `pages`, checks their growth with the bodies', and
 * decides them after the articles.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorCode, type ProposalBlockGroup, type ProposalItem } from "../../lib/api.ts";
import {
  type BranchChoice,
  type BranchOutcome,
  chooseAll,
  chooseOne,
  decisionOf,
  mergeChoice,
  REFETCH_CODES,
} from "../../lib/run-review.ts";
import type { PageApply } from "./usePageReview.ts";
import { runsToReviewKey } from "./useRunsToReview.ts";

/** Groups one read asks for (the API's most). */
const PAGE = 100;
/** Reads of one branch at most: a run branch holds at most 2,000 operations. */
const MAX_PAGES = 25;
/** How often the run is read again while the screen is open. */
export const REVIEW_REFRESH_MS = 20_000;

/** Every group of a branch, a page at a time. */
export async function allGroups(
  siteId: string,
  proposalId: string,
): Promise<{ groups: ProposalBlockGroup[]; problem?: string }> {
  const groups: ProposalBlockGroup[] = [];
  let offset: number | undefined = 0;
  for (let page = 0; offset !== undefined && page < MAX_PAGES; page++) {
    const read = await api.proposals.blocks(siteId, proposalId, { offset, limit: PAGE });
    if (read.problem !== undefined) return { groups, problem: read.problem };
    groups.push(...read.groups);
    offset = read.nextOffset;
  }
  return { groups };
}

/** One article's branch as the screen shows it. */
export interface ReviewBranch {
  item: ProposalItem;
  /** Its groups; `undefined` while the first read runs. */
  groups: ProposalBlockGroup[] | undefined;
  /** The body is gone or takes no proposals: nothing applies, only rejecting is left. */
  problem?: string;
  failed: unknown;
  entry: ContentEntry | undefined;
  choice: BranchChoice | undefined;
}

/** What the last Apply did to one article or page. */
export interface ReviewResult {
  proposalId: string;
  /** Absent: an article's body. */
  kind?: "page";
  nodeId: string;
  title: string | undefined;
  outcome: BranchOutcome;
  /** `failed`: the API's error, for `apiErrorText`. */
  error?: unknown;
}

export type ApplyAnswer = { kind: "grew" } | { kind: "done"; results: ReviewResult[] };

const openBodies = (items: readonly ProposalItem[]) =>
  items.filter((i) => i.proposal.status === "open" && i.proposal.sectionId === undefined);

export function useRunReview(siteId: string, runId: string, enabled: boolean, pages?: PageApply) {
  const qc = useQueryClient();
  const runKey = useMemo(() => ["run-review", siteId, runId], [siteId, runId]);
  const run = useQuery({
    queryKey: runKey,
    queryFn: () => api.proposals.byRun(siteId, runId),
    enabled,
    refetchInterval: REVIEW_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const items = useMemo(() => openBodies(run.data?.items ?? []), [run.data]);
  const blocks = useQueries({
    queries: items.map((i) => ({
      // The operation count is in the key: a branch that grew is read again.
      queryKey: ["run-review-blocks", siteId, i.proposal.id, i.proposal.ops.length],
      queryFn: () => allGroups(siteId, i.proposal.id),
      enabled,
    })),
  });
  const nodeIds = useMemo(() => [...new Set(items.map((i) => i.proposal.nodeId))], [items]);
  const entries = useQueries({
    queries: nodeIds.map((id) => ({
      queryKey: ["entry", siteId, id],
      queryFn: () => api.entries.get(siteId, id),
      enabled,
    })),
  });
  const [choices, setChoices] = useState<Record<string, BranchChoice>>({});
  const [results, setResults] = useState<ReviewResult[]>([]);

  // Groups read for the first time, or again after the branch grew, merge into the choice
  // (`reads` changes with every read of any branch).
  const reads = blocks.map((b) => b.dataUpdatedAt).join(" ");
  useEffect(() => {
    setChoices((prev) => {
      let next = prev;
      items.forEach((item, i) => {
        const groups = blocks[i]?.data?.groups;
        if (!groups) return;
        const id = item.proposal.id;
        const merged = mergeChoice(prev[id], groups);
        if (merged !== prev[id]) next = { ...next, [id]: merged };
      });
      return next;
    });
  }, [items, reads]);

  const branches: ReviewBranch[] = items.map((item, i) => {
    const data = blocks[i]?.data;
    return {
      item,
      groups: data?.groups,
      ...(data?.problem !== undefined ? { problem: data.problem } : {}),
      failed: blocks[i]?.error ?? null,
      entry: entries[nodeIds.indexOf(item.proposal.nodeId)]?.data,
      choice: choices[item.proposal.id],
    };
  });

  const choose = useCallback(
    (proposalId: string, groups: readonly ProposalBlockGroup[], change: ChoiceChange) =>
      setChoices((prev) => ({
        ...prev,
        [proposalId]:
          change.kind === "all"
            ? chooseAll(prev[proposalId], groups, change.on)
            : chooseOne(prev[proposalId], change.group, change.on),
      })),
    [],
  );

  const apply = useMutation({
    mutationFn: async (): Promise<ApplyAnswer> => {
      const fresh = await api.proposals.byRun(siteId, runId);
      const shown = new Map(items.map((i) => [i.proposal.id, i.proposal.ops.length]));
      const now = openBodies(fresh.items);
      const bodiesGrew = now.some(
        (i) => (shown.get(i.proposal.id) ?? -1) !== i.proposal.ops.length,
      );
      if (bodiesGrew) qc.setQueryData(runKey, fresh);
      const pagesGrew = (await pages?.grew()) === true;
      if (bodiesGrew || pagesGrew) return { kind: "grew" };
      const decided: ReviewResult[] = [];
      // A branch whose groups are not read is left open: nothing about it was shown.
      for (const branch of branches) if (branch.groups) decided.push(await decide(siteId, branch));
      decided.push(...((await pages?.decide()) ?? []));
      return { kind: "done", results: decided };
    },
    onSuccess: (answer) => {
      if (answer.kind === "done") setResults(answer.results);
    },
    onSettled: async (answer) => {
      const moved =
        answer?.kind !== "done" ||
        answer.results.some((r) => r.outcome !== "failed" || REFETCH_CODES.has(code(r)));
      if (!moved) return;
      await pages?.settle();
      await qc.invalidateQueries({ queryKey: runKey });
      await qc.invalidateQueries({ queryKey: runsToReviewKey(siteId) });
      for (const id of nodeIds) await qc.invalidateQueries({ queryKey: ["entry", siteId, id] });
    },
  });

  const loading = run.isPending || blocks.some((b) => b.isPending);
  /** Apply can run: the reads are done and some branch's groups are in (one that failed to read stays open). */
  const ready = !loading && branches.some((b) => b.groups !== undefined);
  return {
    run,
    runs: run.data?.runs,
    branches,
    results,
    choose,
    apply,
    loading,
    ready,
    agentName: items[0]?.proposal.actor.name ?? items[0]?.proposal.actor.id,
  };
}

export type ChoiceChange =
  | { kind: "all"; on: boolean }
  | { kind: "one"; group: ProposalBlockGroup; on: boolean };

const code = (r: ReviewResult) => errorCode(r.error) ?? "";

/** Decides one branch as its choice says, and how that ended. */
async function decide(siteId: string, branch: ReviewBranch): Promise<ReviewResult> {
  const { proposal } = branch.item;
  const base = { proposalId: proposal.id, nodeId: proposal.nodeId, title: branch.entry?.title };
  const decision = decisionOf(branch.groups ?? [], branch.choice);
  try {
    if (decision.kind === "reject") {
      await api.proposals.reject(siteId, proposal.id);
      return { ...base, outcome: "rejected" };
    }
    const { proposal: done } = await api.proposals.accept(siteId, proposal.id, decision.ops);
    return { ...base, outcome: done.status === "partial" ? "partial" : "accepted" };
  } catch (error) {
    return { ...base, outcome: "failed", error };
  }
}
