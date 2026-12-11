/**
 * The page editor's pending overlay of agents' page proposals (RFC-0058 §6, phase C6b, DESIGN.md
 * §2an): a `SectionCard` "Agent proposals" first in the form while the page has open ones, one
 * `ProposalPanel` each. Accepting writes the page at once (the agent as the writer, `via:
 * "proposal"`), so it waits while the form has unsaved changes; the server's refusals are toasts
 * through `apiErrorText` (409 `proposal_decided` when someone else decided first, #626), and the
 * list and the page are asked again. Nothing while there are none.
 */
import { Badge, SectionCard } from "@cloudhal/ui";
import { Robot } from "@phosphor-icons/react";
import { useT } from "../../i18n/index.tsx";
import { apiErrorText } from "../../lib/api-errors.ts";
import { useToast } from "../Toast.ts";
import type { MarkContext } from "./ProposalMarks.tsx";
import { ProposalPanel } from "./ProposalPanel.tsx";
import type { PageProposalsState } from "./usePageProposals.ts";

export function PageProposalsCard({
  proposals,
  ctx,
  dirty,
  readOnly,
  onPreview,
  onDecided,
}: {
  proposals: PageProposalsState;
  ctx: MarkContext;
  dirty: boolean;
  readOnly: boolean;
  /** A proposal's result is to be shown: the preview column opens. */
  onPreview: () => void;
  /** After a decision: reload the page. */
  onDecided: () => void;
}) {
  const t = useT("pageProposals");
  const core = useT();
  const toast = useToast();
  const { items, marks, decide, previewing, setPreviewing } = proposals;
  if (items.length === 0) return null;
  const onDecide = (id: string, accept: boolean, components?: string[]) =>
    decide.mutate(
      accept
        ? { id, accept: true as const, ...(components ? { components } : {}) }
        : { id, accept: false as const },
      {
        onSuccess: (result) => {
          if ("page" in result) {
            const left = result.proposal.stale?.length ?? 0;
            toast.success(
              t("pageProposals.accepted", { count: result.proposal.accepted?.length ?? 0 }),
              left > 0 ? t("pageProposals.leftOut", { count: left }) : undefined,
            );
          } else toast.success(t("pageProposals.rejected"));
          onDecided();
        },
        onError: (e) => {
          toast.error(t("pageProposals.failed"), apiErrorText(core, e));
          onDecided();
        },
      },
    );
  return (
    <SectionCard
      title={t("pageProposals.title")}
      icon={<Robot size={16} />}
      description={t("pageProposals.description")}
      actions={<Badge variant="info">{t("pageProposals.count", { count: items.length })}</Badge>}
    >
      <div className="grid min-w-0 gap-3" data-page-proposals="">
        {items.map((item) => (
          <ProposalPanel
            key={item.proposal.id}
            item={item}
            marks={marks.filter((m) => m.proposalId === item.proposal.id)}
            ctx={ctx}
            dirty={dirty}
            readOnly={readOnly}
            busy={decide.isPending && decide.variables?.id === item.proposal.id}
            previewing={previewing}
            onPreview={(p) => {
              setPreviewing(p);
              if (p) onPreview();
            }}
            onDecide={(accept, components) => onDecide(item.proposal.id, accept, components)}
          />
        ))}
      </div>
    </SectionCard>
  );
}
