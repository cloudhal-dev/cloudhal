/**
 * "Review run" (RFC-0058 E8): the way into the run review from where a run's work shows, a run
 * branch in the editors' suggestions (`BodyProposals`) and a run's row in the live activity panel
 * (`RoomActivity`). A small ghost link to `/sites/:siteId/runs/:runId/review`.
 */
import { LinkButton } from "@cloudhal/ui";
import { ListChecks } from "@phosphor-icons/react";
import { useT } from "../../i18n/index.tsx";

/** The review's address. */
export const runReviewHref = (siteId: string, runId: string): string =>
  `/sites/${siteId}/runs/${encodeURIComponent(runId)}/review`;

export function ReviewRunLink({
  siteId,
  runId,
  label,
}: {
  siteId: string;
  runId: string;
  /** The run as the place names it (its label, else its id). */
  label: string;
}) {
  const t = useT("runReview");
  return (
    <LinkButton
      href={runReviewHref(siteId, runId)}
      variant="ghost"
      size="sm"
      icon={ListChecks}
      aria-label={t("runReview.linkLabel", { label })}
      data-review-run={runId}
    >
      {t("runReview.link")}
    </LinkButton>
  );
}
