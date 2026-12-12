/**
 * Site › Approvals › Run review (RFC-0058 E8–E9, DESIGN.md §2as): a run's branches on article
 * bodies and its page proposals, its child runs' included, reviewed block by block or part by part
 * and decided once per article and per page. On from the `coordination` level; below it the page
 * says the review is off. The header names the run, its agent, whom it acts for and its mode; then
 * the overview (a `Table`, or `SectionEmpty` when nothing waits), one card per article, one per
 * page (with its result in a dialog), and the "Decide" card that applies every choice.
 */
import { Banner, PageLayout, SectionCard, SectionEmpty, SkeletonLine, Table } from "@cloudhal/ui";
import { CheckCircle, Info, ListChecks, Warning } from "@phosphor-icons/react";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { SiteCrumbs } from "../components/Crumbs.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { ArticleReview } from "../components/run-review/ArticleReview.tsx";
import {
  PagePreviewDialog,
  type PagePreviewing,
} from "../components/run-review/PagePreviewDialog.tsx";
import { PageReview, useReviewMarks } from "../components/run-review/PageReview.tsx";
import {
  type ReviewRow,
  RunReviewApply,
  SummaryRow,
} from "../components/run-review/RunReviewSummary.tsx";
import { announceApply, reviewTotals, type What } from "../components/run-review/review-model.ts";
import { type RunHeader, reviewGate, runHeader } from "../components/run-review/run-header.ts";
import { usePageReview } from "../components/run-review/usePageReview.ts";
import { useRunReview } from "../components/run-review/useRunReview.ts";
import { useToast } from "../components/Toast.ts";
import { type TFunction, useT } from "../i18n/index.tsx";
import { useLobby } from "../lib/use-live.ts";

type RT = TFunction<"runReview">;

/** "Claude for Ada · Auto", as much of it as is known. */
function whoText(t: RT, h: RunHeader): string | undefined {
  if (!h.agent) return undefined;
  if (!h.mode) return h.agent;
  const mode = t(`agents.modes.names.${h.mode}`);
  return h.principal
    ? t("runReview.who", { agent: h.agent, principal: h.principal, mode })
    : t("runReview.whoMode", { agent: h.agent, mode });
}

/** "Articles and pages": the run's articles and pages in a `Table`, or that nothing waits. */
function ReviewOverview({ rows, what }: { rows: readonly ReviewRow[]; what: What }) {
  const t = useT("runReview");
  return (
    <SectionCard
      title={t("runReview.summary.title", { what })}
      icon={<ListChecks size={16} />}
      description={rows.length > 0 ? t("runReview.description") : undefined}
      flush
    >
      {rows.length === 0 ? (
        <SectionEmpty
          icon={<CheckCircle size={32} className="text-kumo-inactive" />}
          title={t("runReview.emptyTitle")}
          description={t("runReview.emptyDescription")}
        />
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.Head>{t("runReview.summary.article", { what })}</Table.Head>
              <Table.Head>{t("runReview.summary.changes")}</Table.Head>
              <Table.Head>{t("runReview.summary.choice")}</Table.Head>
              <Table.Head>{t("runReview.summary.result")}</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <SummaryRow key={row.id} row={row} />
            ))}
          </Table.Body>
        </Table>
      )}
    </SectionCard>
  );
}

export function RunReviewPage() {
  const t = useT("runReview");
  const toast = useToast();
  const { siteId, runId } = useParams({ from: "/sites/$siteId/runs/$runId/review" });
  const lobby = useLobby(siteId);
  const gate = reviewGate(lobby);
  const pages = usePageReview(siteId, runId, gate === "on");
  const review = useRunReview(siteId, runId, gate === "on", pages.apply);
  const marksOf = useReviewMarks(siteId, lobby);
  const [previewing, setPreviewing] = useState<PagePreviewing>();
  const firstPage = pages.pages[0]?.item.proposal.actor;
  const header = runHeader(lobby, runId, {
    scope: review.runs?.ids ?? pages.run.data?.runs.ids,
    agent: review.agentName ?? firstPage?.name ?? firstPage?.id,
  });
  const who = whoText(t, header);
  const { ticked, total, ready, rows, what, truncated } = reviewTotals(review, pages, t);
  const busy = review.apply.isPending;
  const apply = () =>
    review.apply.mutate(undefined, {
      onSuccess: (answer) => announceApply(answer, { t, toast, runId }),
    });

  return (
    <PageLayout
      crumbs={
        <SiteCrumbs
          siteId={siteId}
          trail={[
            { label: t("pageHeaders.approvals.title"), href: `/sites/${siteId}/approvals` },
            { label: t("runReview.crumb") },
          ]}
          copy={runId}
        />
      }
      title={
        header.label
          ? t("runReview.title", { label: header.label })
          : t("runReview.titleId", { id: runId })
      }
      description={who}
    >
      {gate === "off" ? (
        <Banner
          variant="secondary"
          icon={<Info weight="fill" />}
          title={t("runReview.offTitle")}
          description={t("runReview.offDescription")}
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-6" data-testid="run-review">
          <ErrorBanner
            error={review.run.error}
            onRetry={() => review.run.refetch()}
            retrying={review.run.isFetching}
          />
          <ErrorBanner
            error={pages.run.error}
            onRetry={() => pages.run.refetch()}
            retrying={pages.run.isFetching}
          />
          {truncated && (
            <Banner
              variant="alert"
              icon={<Warning weight="fill" />}
              title={t("runReview.truncatedTitle")}
              description={t("runReview.truncated")}
            />
          )}
          {gate === "pending" || review.run.isPending || pages.run.isPending ? (
            <SectionCard title={t("runReview.summary.title", { what: "both" })}>
              <div className="grid gap-3" role="status">
                <span className="sr-only">{t("common.loading")}</span>
                <SkeletonLine minWidth={30} maxWidth={45} />
                <SkeletonLine minWidth={60} maxWidth={90} />
              </div>
            </SectionCard>
          ) : (
            <>
              <ReviewOverview rows={rows} what={what} />
              {review.branches.map((branch) => (
                <ArticleReview
                  key={branch.item.proposal.id}
                  siteId={siteId}
                  branch={branch}
                  busy={busy}
                  onChoose={(change) =>
                    review.choose(branch.item.proposal.id, branch.groups ?? [], change)
                  }
                />
              ))}
              {pages.pages.map((page) => (
                <PageReview
                  key={page.item.proposal.id}
                  siteId={siteId}
                  page={page}
                  ctx={marksOf(page)}
                  busy={busy}
                  onChoose={(change) =>
                    pages.choose(page.item.proposal.id, page.parts ?? [], change)
                  }
                  onPreview={(components) => setPreviewing({ page, components })}
                />
              ))}
              {(review.branches.length > 0 || pages.pages.length > 0) && (
                <RunReviewApply
                  ticked={ticked}
                  total={total}
                  ready={ready}
                  busy={busy}
                  onApply={apply}
                />
              )}
            </>
          )}
        </div>
      )}
      <PagePreviewDialog
        siteId={siteId}
        previewing={previewing}
        ctxOf={marksOf}
        onClose={() => setPreviewing(undefined)}
      />
    </PageLayout>
  );
}
