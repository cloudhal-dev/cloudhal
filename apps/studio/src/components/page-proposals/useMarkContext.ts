/**
 * What the page editor's proposal marks and card share (RFC-0058 §6, phase C6b): each proposal's
 * agent (`agent.ts`) and each part's name, looked up in the stored page and in what the proposals
 * make of it, sections titled as the section list titles them.
 */
import type { Page, Section } from "@cloudhal/core-contracts";
import { useMemo } from "react";
import { useT } from "../../i18n/index.tsx";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { useProposalAgent } from "./agent.ts";
import type { MarkContext } from "./ProposalMarks.tsx";
import type { PageProposalsState } from "./usePageProposals.ts";
import { partNamer } from "./words.ts";

export function useMarkContext({
  proposals,
  room,
  stored,
  blockTitle,
}: {
  proposals: PageProposalsState;
  room: LiveRoomState;
  stored: Page | undefined;
  /** A component section's block title (`useBlockTitle`). */
  blockTitle: (type: string) => string;
}): MarkContext {
  const t = useT("pageProposals");
  const agentFor = useProposalAgent(room);
  const { items, proposed } = proposals;
  return useMemo(() => {
    const byId = new Map(items.map((i) => [i.proposal.id, i.proposal]));
    const title = (s: Section) =>
      s.kind === "component" ? blockTitle(s.type) : t(`editor.sectionKinds.${s.kind}`);
    const pages = [stored, ...[...proposed.values()].map((p) => p?.page)];
    return {
      agentOf: (id: string) => {
        const p = byId.get(id);
        return p ? agentFor(p) : undefined;
      },
      nameOf: partNamer(t, pages, title),
    };
  }, [items, proposed, stored, blockTitle, t, agentFor]);
}
