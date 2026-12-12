/**
 * Runs to review (RFC-0058 E10, DESIGN.md §2as): the runs whose open proposals wait for a person
 * (`GET …/proposals/runs`), shared by the Approvals page's card and the sidebar's Approvals count.
 * On from the `coordination` level, as the review is (decision 1 on #538): the answer carries the
 * site's level, so neither needs the lobby; below it the server lists nothing and both show
 * nothing. Polled every minute while the site surface is open; an Apply in the review refreshes it.
 * A server without the route answers 404 once and is not polled again.
 */
import { useQuery } from "@tanstack/react-query";
import { api, isNotEnabled, liveAtLeast, type RunsToReview } from "../../lib/api.ts";

/** Query key of one site's runs to review; invalidate it after a decision. */
export const runsToReviewKey = (siteId: string) => ["runs-to-review", siteId] as const;

/** Runs the card lists (the newest; the count covers them all). */
export const RUNS_TO_REVIEW_SHOWN = 50;
const POLL_MS = 60_000;

export function useRunsToReview(siteId: string, enabled = true) {
  return useQuery({
    queryKey: runsToReviewKey(siteId),
    queryFn: () => api.proposals.runs(siteId, { limit: RUNS_TO_REVIEW_SHOWN }),
    enabled,
    retry: (count: number, error: unknown) => !isNotEnabled(error) && count < 1,
    refetchInterval: (query) => (isNotEnabled(query.state.error) ? false : POLL_MS),
  });
}

/** Whether the answer is from a site where the review is on. */
export const reviewOn = (data: RunsToReview | undefined): data is RunsToReview =>
  data !== undefined && liveAtLeast(data.level, "coordination");

/** The sidebar's share of the Approvals count: the runs to review, none below `coordination`. */
export function useRunsToReviewCount(siteId: string, enabled: boolean): number {
  const data = useRunsToReview(siteId, enabled).data;
  return reviewOn(data) ? data.total : 0;
}
