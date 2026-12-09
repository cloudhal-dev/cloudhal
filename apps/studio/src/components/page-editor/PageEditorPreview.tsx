/**
 * The page editor's preview column (DESIGN.md §2f): the draft as the form holds it, or while a
 * page proposal's result is asked for (RFC-0058 C6b), what accepting its chosen parts would make
 * of the page.
 */
import type { Page } from "@cloudhal/core-contracts";
import { api } from "../../lib/api.ts";
import { DraftEditorPreview } from "../DraftPreview.tsx";
import { ProposalPreview } from "../page-proposals/ProposalPreview.tsx";
import type { PageEditorState } from "./usePageEditor.ts";

export function PageEditorPreview({
  ed,
  draft,
  siteId,
  pageId,
}: {
  ed: PageEditorState;
  draft: Page;
  siteId: string;
  pageId: string;
}) {
  const { previewing } = ed.proposals;
  if (previewing)
    return (
      <ProposalPreview
        siteId={siteId}
        pageId={pageId}
        rev={draft.rev}
        name={draft.path}
        previewing={previewing}
        ctx={ed.marks}
      />
    );
  return (
    <DraftEditorPreview
      queryKey={["page-preview", siteId, pageId]}
      src={api.preview.page(siteId, pageId)}
      rev={draft.rev}
      name={draft.path}
      dirty={ed.dirty}
      input={{
        id: draft.id,
        siteId: draft.siteId,
        title: draft.title,
        seo: draft.seo,
        sections: draft.sections,
      }}
      render={api.pages.previewDraft}
    />
  );
}
