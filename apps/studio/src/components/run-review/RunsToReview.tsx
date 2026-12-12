/**
 * "Runs to review" (RFC-0058 E10, decision 5 on #538; DESIGN.md §2as): a flush `SectionCard` on
 * the Approvals page listing the runs whose open changes to articles and pages wait for a person,
 * child runs grouped under the run whose review covers them, newest first, each linked to its run
 * review. `SectionEmpty` when none waits. Drawn only where the review is on (`coordination` and
 * above, from the answer's level); below it, on a server without the route, and while the first
 * answer is on its way, nothing is drawn.
 */
import { Link, SectionCard, SectionEmpty, StatusIndicator, Table, Text } from "@cloudhal/ui";
import { CheckCircle, ListChecks } from "@phosphor-icons/react";
import { type TFunction, useT } from "../../i18n/index.tsx";
import { isNotEnabled, type RunToReview } from "../../lib/api.ts";
import { ErrorBanner } from "../ErrorBanner.tsx";
import { RelativeTime } from "../RelativeTime.tsx";
import { runReviewHref } from "./ReviewRunLink.tsx";
import { reviewOn, useRunsToReview } from "./useRunsToReview.ts";

type RT = TFunction<"runReview">;

/** "Writer", or "Writer and 2 more" when other agents filed some of it. */
function agentText(t: RT, run: RunToReview): string {
  const agent = run.agent.name ?? run.agent.id;
  return run.agents > 1 ? t("runReview.runs.agents", { agent, count: run.agents - 1 }) : agent;
}

function RunRow({ siteId, run }: { siteId: string; run: RunToReview }) {
  const t = useT("runReview");
  const running = run.state === "running";
  return (
    <Table.Row data-run-to-review={run.runId}>
      <Table.Cell>
        <div className="flex min-w-0 flex-col">
          <Link href={runReviewHref(siteId, run.runId)} variant="plain">
            {run.label ?? <span className="font-mono">{run.runId}</span>}
          </Link>
          {run.runs > 1 && (
            <Text variant="secondary" size="xs" as="span">
              {t("runReview.runs.grouped", { count: run.runs })}
            </Text>
          )}
        </div>
      </Table.Cell>
      <Table.Cell>
        <Text size="sm" as="span">
          {agentText(t, run)}
        </Text>
      </Table.Cell>
      <Table.Cell>
        <Text size="sm" as="span">
          {t("runReview.runs.changes", { count: run.proposals, nodes: run.nodes })}
        </Text>
      </Table.Cell>
      <Table.Cell>
        <StatusIndicator
          label={t("runReview.runs.state", { state: running ? "running" : "ended" })}
          tone={running ? "success" : "neutral"}
        />
      </Table.Cell>
      <Table.Cell>
        <RelativeTime iso={run.newestAt} />
      </Table.Cell>
    </Table.Row>
  );
}

export function RunsToReview({ siteId }: { siteId: string }) {
  const t = useT("runReview");
  const runs = useRunsToReview(siteId);
  if (runs.error && !isNotEnabled(runs.error))
    return (
      <ErrorBanner error={runs.error} onRetry={() => runs.refetch()} retrying={runs.isFetching} />
    );
  const data = runs.data;
  if (!reviewOn(data)) return null;
  const more = data.items.length < data.total;
  return (
    <div className="min-w-0" data-testid="runs-to-review">
      <SectionCard
        id="runs"
        title={t("runReview.runs.title")}
        icon={<ListChecks size={16} />}
        description={
          data.items.length > 0
            ? t("runReview.runs.description", {
                more: more ? "yes" : "no",
                shown: data.items.length,
                total: data.total,
                truncated: data.truncated ? "yes" : "no",
              })
            : undefined
        }
        flush
      >
        {data.items.length === 0 ? (
          <SectionEmpty
            icon={<CheckCircle size={32} className="text-kumo-inactive" />}
            title={t("runReview.runs.emptyTitle")}
            description={t("runReview.runs.emptyDescription")}
          />
        ) : (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("runReview.runs.run")}</Table.Head>
                <Table.Head>{t("runReview.runs.agent")}</Table.Head>
                <Table.Head>{t("runReview.runs.changesHead")}</Table.Head>
                <Table.Head>{t("runReview.runs.stateHead")}</Table.Head>
                <Table.Head>{t("runReview.runs.last")}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {data.items.map((run) => (
                <RunRow key={run.runId} siteId={siteId} run={run} />
              ))}
            </Table.Body>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}
