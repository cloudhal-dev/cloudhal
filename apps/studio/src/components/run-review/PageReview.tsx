/**
 * One page in the run review (RFC-0058 E9, DESIGN.md §2as): a flush `SectionCard` named by the
 * page, "3 of 5 ticked" with **Accept all** and **Accept none** in its header, then one row per
 * part of the proposal (`proposalMarks`): a checkbox naming the change ("Change Heading in Hero",
 * the page editor's words), and for a part that cannot be ticked a `Badge` and why: it no longer
 * applies, or it adds or changes a Form the person may not (the card's description then says Forms
 * are kept). Its footer opens the page in the editor and **Preview result**, the page as the
 * ticked parts would make it (`PagePreviewDialog`).
 */
import type { Section } from "@cloudhal/core-contracts";
import {
  Badge,
  Button,
  Checkbox,
  LinkButton,
  SectionCard,
  SectionEmpty,
  SkeletonLine,
  Text,
} from "@cloudhal/ui";
import { Eye, FileText, PencilSimple, Warning } from "@phosphor-icons/react";
import { useMemo } from "react";
import { useT } from "../../i18n/index.tsx";
import type { PageProposal } from "../../lib/api.ts";
import type { LiveSnapshot } from "../../lib/live-client.ts";
import { chosenParts, pageCountOf, type ReviewPart } from "../../lib/run-review-pages.ts";
import { useBlockTitle, useBlockTypes } from "../BlockSection.tsx";
import { useProposalAgent } from "../page-proposals/agent.ts";
import type { MarkContext } from "../page-proposals/ProposalMarks.tsx";
import { partNamer } from "../page-proposals/words.ts";
import type { PartChange, ReviewPage } from "./usePageReview.ts";

/** Each page's `MarkContext`: its proposal's agent, and parts named from its page and result. */
export function useReviewMarks(
  siteId: string,
  lobby: Pick<LiveSnapshot, "presence" | "runs">,
): (page: ReviewPage) => MarkContext {
  const t = useT("pageProposals");
  const agentFor = useProposalAgent(lobby);
  const blockTitle = useBlockTitle(useBlockTypes(siteId));
  return useMemo(() => {
    const title = (s: Section) =>
      s.kind === "component" ? blockTitle(s.type) : t(`editor.sectionKinds.${s.kind}`);
    return (page: ReviewPage) => {
      const proposal: PageProposal = page.item.proposal;
      return {
        agentOf: (id: string) => (id === proposal.id ? agentFor(proposal) : undefined),
        nameOf: partNamer(t, [page.page, page.preview?.page], title),
      };
    };
  }, [t, agentFor, blockTitle]);
}

export function PageReview({
  siteId,
  page,
  ctx,
  busy,
  onChoose,
  onPreview,
}: {
  siteId: string;
  page: ReviewPage;
  ctx: MarkContext;
  busy: boolean;
  onChoose: (change: PartChange) => void;
  /** Opens the result of the ticked parts. */
  onPreview: (components: string[]) => void;
}) {
  const t = useT("runReview");
  const { proposal, problem } = page.item;
  const title = page.page?.title || t("runReview.page.untitled");
  const parts = page.parts ?? [];
  const { ticked, total } = pageCountOf(parts, page.choice);
  const kept = parts.some((p) => p.blocked === "forms");
  return (
    <div className="min-w-0" data-review-page={proposal.id}>
      <SectionCard
        id={`review-${proposal.id}`}
        title={title}
        icon={<FileText size={16} />}
        description={kept ? t("runReview.page.formsKept") : undefined}
        flush
        actions={
          <>
            <Badge variant="secondary">{t("runReview.ticked", { count: ticked, total })}</Badge>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || ticked === total}
              onClick={() => onChoose({ kind: "all", on: true })}
            >
              {t("runReview.acceptAll")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || ticked === 0}
              onClick={() => onChoose({ kind: "all", on: false })}
            >
              {t("runReview.acceptNone")}
            </Button>
          </>
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <LinkButton
              href={`/sites/${siteId}/pages/${encodeURIComponent(proposal.nodeId)}`}
              variant="ghost"
              size="sm"
              icon={PencilSimple}
              aria-label={t("runReview.page.openLabel", { page: title })}
            >
              {t("runReview.open")}
            </LinkButton>
            <Button
              variant="secondary"
              size="sm"
              icon={<Eye />}
              disabled={ticked === 0 || problem !== undefined}
              aria-label={t("runReview.page.previewLabel", { page: title })}
              onClick={() => onPreview(chosenParts(parts, page.choice))}
            >
              {t("runReview.page.preview")}
            </Button>
          </div>
        }
      >
        <PageParts page={page} ctx={ctx} busy={busy} onChoose={onChoose} />
      </SectionCard>
    </div>
  );
}

function PageParts({
  page,
  ctx,
  busy,
  onChoose,
}: {
  page: ReviewPage;
  ctx: MarkContext;
  busy: boolean;
  onChoose: (change: PartChange) => void;
}) {
  const t = useT("runReview");
  if (page.parts === undefined)
    return page.failed ? (
      <SectionEmpty
        icon={<Warning size={32} className="text-kumo-inactive" />}
        title={t("runReview.page.failed")}
      />
    ) : (
      <div className="grid gap-3 px-5 py-4" role="status">
        <span className="sr-only">{t("common.loading")}</span>
        <SkeletonLine minWidth={30} maxWidth={45} />
        <SkeletonLine minWidth={60} maxWidth={90} />
      </div>
    );
  if (page.item.problem !== undefined)
    return (
      <SectionEmpty
        icon={<Warning size={32} className="text-kumo-inactive" />}
        title={t("runReview.stale")}
        description={t("runReview.page.problem")}
      />
    );
  return (
    <div className="divide-y divide-kumo-hairline">
      {page.parts.map((part) => (
        <PartRow
          key={part.mark.id}
          part={part}
          name={ctx.nameOf(part.mark)}
          checked={page.choice?.ticked.has(part.mark.id) ?? false}
          busy={busy}
          onChange={(on) => onChoose({ kind: "one", part, on })}
        />
      ))}
    </div>
  );
}

function PartRow({
  part,
  name,
  checked,
  busy,
  onChange,
}: {
  part: ReviewPart;
  name: string;
  checked: boolean;
  busy: boolean;
  onChange: (on: boolean) => void;
}) {
  const t = useT("runReview");
  const tp = useT("pageProposals");
  const { change } = part.mark;
  const { blocked } = part;
  return (
    <div
      className="grid min-w-0 gap-1.5 px-5 py-4"
      data-review-part={part.mark.id}
      data-blocked={blocked}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          label={tp("pageProposals.part", {
            change: change === "stale" ? "changed" : change,
            part: name,
          })}
          checked={checked}
          disabled={busy || blocked !== undefined}
          onCheckedChange={(on: boolean) => onChange(on)}
        />
        {blocked === "stale" && <Badge variant="warning">{t("runReview.stale")}</Badge>}
        {blocked === "forms" && <Badge variant="secondary">{t("runReview.page.formKept")}</Badge>}
      </div>
      {blocked && (
        <Text variant="secondary" size="sm">
          {blocked === "stale" ? t("runReview.page.staleWhy") : t("runReview.page.formWhy")}
        </Text>
      )}
    </div>
  );
}
