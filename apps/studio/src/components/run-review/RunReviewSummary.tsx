/**
 * The run review's overview rows and its one decision (RFC-0058 E8–E9, DESIGN.md §2as): the rows
 * of the page's "Articles and pages" table (each article or page, its changes, the person's choice
 * and how the last Apply ended for it), and the "Decide" card whose footer applies every choice at once ("Accept 7
 * of 9", "Reject all"), its description the approval rule for a run's work.
 */
import { Badge, Button, SectionCard, Table, Text, Tooltip } from "@cloudhal/ui";
import { Scales } from "@phosphor-icons/react";
import { useT } from "../../i18n/index.tsx";
import { apiErrorText } from "../../lib/api-errors.ts";
import { countOf } from "../../lib/run-review.ts";
import { pageCountOf } from "../../lib/run-review-pages.ts";
import type { ReviewPage } from "./usePageReview.ts";
import type { ReviewBranch, ReviewResult } from "./useRunReview.ts";

const RESULT_VARIANT = {
  accepted: "success",
  partial: "info",
  rejected: "secondary",
  failed: "error",
} as const;

export function ResultBadge({ result }: { result: ReviewResult }) {
  const t = useT("runReview");
  const badge = (
    <Badge variant={RESULT_VARIANT[result.outcome]}>
      {t("runReview.result", { result: result.outcome })}
    </Badge>
  );
  if (result.outcome !== "failed") return badge;
  return (
    <Tooltip content={apiErrorText(t, result.error)}>
      <span className="inline-flex">{badge}</span>
    </Tooltip>
  );
}

/** One overview row: an open article or page with its choice, or one the last Apply decided. */
export interface ReviewRow {
  id: string;
  title: string;
  /** Ticked and tickable changes, once they are read. */
  count?: { ticked: number; total: number };
  result?: ReviewResult;
}

/** What has no title of its own: an article, or a page. */
export interface Untitled {
  article: string;
  page: string;
}

/** The overview's rows: open articles, open pages, then those the last Apply decided and closed. */
export function reviewRows(
  open: { branches: readonly ReviewBranch[]; pages: readonly ReviewPage[] },
  results: readonly ReviewResult[],
  untitled: Untitled,
): ReviewRow[] {
  const byId = new Map(results.map((r) => [r.proposalId, r]));
  const row = (id: string, title: string, count: ReviewRow["count"]): ReviewRow => {
    const result = byId.get(id);
    return { id, title, ...(count ? { count } : {}), ...(result ? { result } : {}) };
  };
  const rows = [
    ...open.branches.map((b) =>
      row(
        b.item.proposal.id,
        b.entry?.title || untitled.article,
        b.groups ? countOf(b.groups, b.choice) : undefined,
      ),
    ),
    ...open.pages.map((p) =>
      row(
        p.item.proposal.id,
        p.page?.title || untitled.page,
        p.parts ? pageCountOf(p.parts, p.choice) : undefined,
      ),
    ),
  ];
  const shown = new Set(rows.map((r) => r.id));
  const untitledOf = (r: ReviewResult) => (r.kind === "page" ? untitled.page : untitled.article);
  return [
    ...rows,
    ...results
      .filter((r) => !shown.has(r.proposalId))
      .map((r) => ({ id: r.proposalId, title: r.title || untitledOf(r), result: r })),
  ];
}

export function SummaryRow({ row }: { row: ReviewRow }) {
  const t = useT("runReview");
  const { count } = row;
  return (
    <Table.Row data-review-row={row.id}>
      <Table.Cell className="min-w-48 max-w-96">
        <Text truncate as="span">
          {row.title}
        </Text>
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        {count ? t("runReview.summary.count", { count: count.total }) : "—"}
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        {count ? t("runReview.summary.pick", { count: count.ticked, total: count.total }) : "—"}
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        {row.result ? (
          <ResultBadge result={row.result} />
        ) : (
          <Text variant="secondary" as="span">
            {t("runReview.summary.notDecided")}
          </Text>
        )}
      </Table.Cell>
    </Table.Row>
  );
}

/** The footer that decides every article at once. */
export function RunReviewApply({
  ticked,
  total,
  ready,
  busy,
  onApply,
}: {
  ticked: number;
  total: number;
  ready: boolean;
  busy: boolean;
  onApply: () => void;
}) {
  const t = useT("runReview");
  return (
    <SectionCard
      title={t("runReview.applyTitle")}
      icon={<Scales size={16} />}
      description={t("runReview.applyDescription")}
      footer={
        <div className="flex justify-end">
          <Button
            variant={ticked === 0 ? "secondary-destructive" : "primary"}
            disabled={!ready}
            loading={busy}
            onClick={onApply}
            data-review-apply=""
          >
            {t("runReview.apply", { count: ticked, total })}
          </Button>
        </div>
      }
    />
  );
}
