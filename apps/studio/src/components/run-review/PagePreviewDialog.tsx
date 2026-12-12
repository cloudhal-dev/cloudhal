/**
 * "Preview result" in the run review (RFC-0058 E9, DESIGN.md §2as): a `LayerDialog` showing the
 * page as the ticked parts would make it now, through the page editor's own `ProposalPreview`
 * (`POST …/page-proposals/:id/preview` with their ids, rendered like an unsaved draft, nothing
 * written). Always mounted; `previewing` opens it.
 */
import { LayerDialog } from "@cloudhal/ui";
import { useT } from "../../i18n/index.tsx";
import type { MarkContext } from "../page-proposals/ProposalMarks.tsx";
import { ProposalPreview } from "../page-proposals/ProposalPreview.tsx";
import type { ReviewPage } from "./usePageReview.ts";

/** The page whose result is shown, and the parts ticked when it was opened. */
export interface PagePreviewing {
  page: ReviewPage;
  components: string[];
}

export function PagePreviewDialog({
  siteId,
  previewing,
  ctxOf,
  onClose,
}: {
  siteId: string;
  previewing: PagePreviewing | undefined;
  ctxOf: (page: ReviewPage) => MarkContext;
  onClose: () => void;
}) {
  const t = useT("runReview");
  const page = previewing?.page;
  const name = page?.page?.title || t("runReview.page.untitled");
  return (
    <LayerDialog.Root open={previewing !== undefined} onOpenChange={(open) => !open && onClose()}>
      <LayerDialog.Content size="xl" closeLabel={t("common.close")}>
        <LayerDialog.Title>{t("runReview.page.previewTitle", { page: name })}</LayerDialog.Title>
        <LayerDialog.Description>{t("runReview.page.previewDescription")}</LayerDialog.Description>
        <LayerDialog.Body>
          {page?.page && previewing && (
            <div
              className="flex h-160 min-h-0 flex-col"
              data-review-preview={page.item.proposal.id}
            >
              <ProposalPreview
                siteId={siteId}
                pageId={page.item.proposal.nodeId}
                rev={page.page.rev}
                name={name}
                previewing={{
                  proposalId: page.item.proposal.id,
                  components: previewing.components,
                }}
                ctx={ctxOf(page)}
              />
            </div>
          )}
        </LayerDialog.Body>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}
