/**
 * The page editor's preview column while it shows a page proposal's result (RFC-0058 §6, phase
 * C6b): what accepting the chosen parts would make of the page now (`POST …/preview` with their
 * ids), rendered like an unsaved draft (`POST …/pages/:id/preview`, nothing written), under an
 * info badge naming whose proposal it is. "Back to the draft" is on the proposal.
 */
import { Badge, Tooltip } from "@cloudhal/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { apiErrorText } from "../../lib/api-errors.ts";
import { EditorPreview } from "../EditorPreview.tsx";
import type { MarkContext } from "./ProposalMarks.tsx";
import type { ProposalPreviewing } from "./usePageProposals.ts";

export function ProposalPreview({
  siteId,
  pageId,
  rev,
  name,
  previewing,
  ctx,
}: {
  siteId: string;
  pageId: string;
  rev: number;
  name: string;
  previewing: ProposalPreviewing;
  ctx: MarkContext;
}) {
  const t = useT("pageProposals");
  const core = useT();
  const { proposalId, components } = previewing;
  const result = useQuery({
    queryKey: ["page-proposal-preview", siteId, pageId, proposalId, components ?? "all", rev],
    queryFn: () => api.pageProposals.preview(siteId, proposalId, components),
    placeholderData: keepPreviousData,
  });
  const page = result.data?.page;
  const html = useQuery({
    queryKey: ["page-proposal-render", siteId, pageId, proposalId, components ?? "all", rev],
    queryFn: () => api.pages.previewDraft(page as NonNullable<typeof page>),
    enabled: page !== undefined,
    placeholderData: keepPreviousData,
  });
  const who = ctx.agentOf(proposalId)?.who ?? "";
  const failed =
    result.data?.problem ??
    ((result.error ?? html.error) ? apiErrorText(core, result.error ?? html.error) : undefined);
  return (
    <div className="contents" data-proposal-preview={proposalId}>
      <EditorPreview
        draft
        src={api.preview.page(siteId, pageId)}
        srcDoc={html.data?.html}
        stale={result.isFetching || html.isFetching}
        rev={rev}
        name={name}
        dirty={false}
        status={
          failed !== undefined ? (
            <Tooltip content={t("pageProposals.previewFailed", { reason: failed })}>
              <span className="inline-flex">
                <Badge variant="warning">{t("pageProposals.previewing", { who })}</Badge>
              </span>
            </Tooltip>
          ) : (
            <Badge variant="info">{t("pageProposals.previewing", { who })}</Badge>
          )
        }
      />
    </div>
  );
}
