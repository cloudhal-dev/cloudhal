/**
 * What the run review's page shows of its articles and pages together (RFC-0058 E8–E9, DESIGN.md
 * §2as): the footer's "Accept n of m", whether Apply can run, the overview's rows, whether the
 * review speaks of articles, pages or both, and the toasts after an Apply.
 */
import type { TFunction } from "../../i18n/index.tsx";
import { countOf } from "../../lib/run-review.ts";
import { pageCountOf } from "../../lib/run-review-pages.ts";
import type { useToast } from "../Toast.ts";
import { type ReviewRow, reviewRows } from "./RunReviewSummary.tsx";
import type { usePageReview } from "./usePageReview.ts";
import type { ApplyAnswer, ReviewResult, useRunReview } from "./useRunReview.ts";

/** What the overview and the toasts speak of. */
export type What = "articles" | "pages" | "both";

export function whatOf(articles: boolean, pages: boolean): What {
  if (articles && !pages) return "articles";
  if (pages && !articles) return "pages";
  return "both";
}

const whatDecided = (results: readonly ReviewResult[]): What =>
  whatOf(
    results.some((r) => r.kind !== "page"),
    results.some((r) => r.kind === "page"),
  );

export interface ReviewTotals {
  ticked: number;
  total: number;
  /** The reads are done and some article's or page's changes are in. */
  ready: boolean;
  rows: ReviewRow[];
  what: What;
  /** Some child runs are left out of either list. */
  truncated: boolean;
}

export function reviewTotals(
  review: ReturnType<typeof useRunReview>,
  pages: ReturnType<typeof usePageReview>,
  t: TFunction<"runReview">,
): ReviewTotals {
  const counts = [
    ...review.branches.map((b) => countOf(b.groups ?? [], b.choice)),
    ...pages.pages.map((p) => pageCountOf(p.parts ?? [], p.choice)),
  ];
  return {
    ticked: counts.reduce((n, c) => n + c.ticked, 0),
    total: counts.reduce((n, c) => n + c.total, 0),
    ready:
      !review.loading &&
      !pages.loading &&
      (review.ready || pages.pages.some((p) => p.parts !== undefined)),
    rows: reviewRows({ branches: review.branches, pages: pages.pages }, review.results, {
      article: t("runReview.untitled"),
      page: t("runReview.page.untitled"),
    }),
    what: whatOf(
      review.branches.length > 0 || review.results.some((r) => r.kind !== "page"),
      pages.pages.length > 0 || review.results.some((r) => r.kind === "page"),
    ),
    truncated: review.runs?.truncated === true || pages.run.data?.runs.truncated === true,
  };
}

/** The toasts after an Apply: grown, or how many were decided and how many not. */
export function announceApply(
  answer: ApplyAnswer,
  o: { t: TFunction<"runReview">; toast: ReturnType<typeof useToast>; runId: string },
): void {
  const { t, toast } = o;
  if (answer.kind === "grew") {
    toast.notice({ id: `run-review-grew-${o.runId}`, title: t("runReview.grew"), tone: "info" });
    return;
  }
  const failed = answer.results.filter((r) => r.outcome === "failed");
  const decided = answer.results.filter((r) => r.outcome !== "failed");
  if (decided.length > 0)
    toast.success(t("runReview.applied", { count: decided.length, what: whatDecided(decided) }));
  if (failed.length > 0)
    toast.error(t("runReview.notApplied", { count: failed.length, what: whatDecided(failed) }));
}
