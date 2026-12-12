/**
 * The run review's overview rows and its one decision (RFC-0058 E8, DESIGN.md §2as): the rows of
 * the page's "Articles" table (each article, its changes, the person's choice and how the last
 * Apply ended for it), and the "Decide" card whose footer applies every choice at once ("Accept 7
 * of 9", "Reject all"), its description the approval rule for a run's work.
 */
import { Badge, Button, SectionCard, Table, Text, Tooltip } from "@cloudhal/ui";
import { Scales } from "@phosphor-icons/react";
import { useT } from "../../i18n/index.tsx";
import { apiErrorText } from "../../lib/api-errors.ts";
import { countOf } from "../../lib/run-review.ts";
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

/** One overview row: an open branch with its choice, or one the last Apply decided. */
export interface ReviewRow {
  id: string;
  title: string;
  branch?: ReviewBranch;
  result?: ReviewResult;
}

/** The overview's rows: the open branches, then those the last Apply decided and closed. */
export function reviewRows(
  branches: readonly ReviewBranch[],
  results: readonly ReviewResult[],
  untitled: string,
): ReviewRow[] {
  const byId = new Map(results.map((r) => [r.proposalId, r]));
  const open = new Set(branches.map((b) => b.item.proposal.id));
  return [
    ...branches.map((b) => {
      const result = byId.get(b.item.proposal.id);
      return {
        id: b.item.proposal.id,
        title: b.entry?.title || untitled,
        branch: b,
        ...(result ? { result } : {}),
      };
    }),
    ...results
      .filter((r) => !open.has(r.proposalId))
      .map((r) => ({ id: r.proposalId, title: r.title || untitled, result: r })),
  ];
}

export function SummaryRow({ row }: { row: ReviewRow }) {
  const t = useT("runReview");
  const groups = row.branch?.groups;
  const count = groups ? countOf(groups, row.branch?.choice) : undefined;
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
