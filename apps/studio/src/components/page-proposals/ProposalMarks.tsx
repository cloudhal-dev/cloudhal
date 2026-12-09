/**
 * A page proposal's marks in place (RFC-0058 §6, phase C6b, DESIGN.md §2an): on a section's card,
 * on a surface component's outline row and on the page card, each part a proposal changes as the
 * agent's glyph chip (who, for whom, mode and run) and a badge saying added, changed, removed or
 * no longer applies. Marks only; deciding is in the proposals card.
 */
import { Badge, PresenceChip, Text } from "@cloudhal/ui";
import { useT } from "../../i18n/index.tsx";
import type { ProposalMark } from "../../lib/page-proposal-marks.ts";
import type { ProposalAgent } from "./agent.ts";
import { CHANGE_VARIANT, type Part } from "./words.ts";

export interface MarkContext {
  /** The agent of a proposal, by its id. */
  agentOf: (proposalId: string) => ProposalAgent | undefined;
  /** A part's name ("Heading in Hero"). */
  nameOf: (part: Part) => string;
}

/** One mark: the agent's chip, then the change; `named` adds the part's name after it. */
export function ProposalMarkChip({
  mark,
  ctx,
  named = false,
}: {
  mark: ProposalMark;
  ctx: MarkContext;
  named?: boolean;
}) {
  const t = useT("pageProposals");
  const agent = ctx.agentOf(mark.proposalId);
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5"
      data-proposal-mark={mark.change}
      data-proposal-part={mark.id}
    >
      {agent && <PresenceChip member={agent.member} size="sm" />}
      <Badge variant={CHANGE_VARIANT[mark.change]}>
        {t("pageProposals.change", { change: mark.change })}
      </Badge>
      {named && (
        <Text size="sm" variant="secondary" as="span">
          {ctx.nameOf(mark)}
        </Text>
      )}
    </span>
  );
}

/** A card's marks, named; nothing when there are none. */
export function ProposalMarks({
  marks,
  ctx,
}: {
  marks: readonly ProposalMark[];
  ctx: MarkContext;
}) {
  if (marks.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-proposal-marks="">
      {marks.map((m) => (
        <ProposalMarkChip key={`${m.proposalId}:${m.id}`} mark={m} ctx={ctx} named />
      ))}
    </div>
  );
}
