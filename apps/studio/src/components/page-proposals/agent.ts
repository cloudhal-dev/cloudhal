/**
 * Who filed a page proposal, as its chip says it (RFC-0058 §6, §8): the agent, whom it acts for
 * and its mode while the page's room shows it (a proposal stores only the agent itself), and the
 * run it belongs to (its label from the room, else its id). The chip's colour is the agent's fixed
 * one, the room's or `actorColor` when the room does not show it.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import { actorColor } from "@cloudhal/core-ts/live-page";
import type { PresenceMember } from "@cloudhal/ui";
import { useCallback } from "react";
import { type TFunction, useT } from "../../i18n/index.tsx";
import type { PageProposal } from "../../lib/api.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";

export interface ProposalAgent {
  /** "Claude for Ada · Auto", or as much of it as is known. */
  who: string;
  /** "Launch post", "Run run_01…", or none outside a run. */
  run?: string;
  /** The glyph chip, named with both. */
  member: PresenceMember;
}

type PT = TFunction<"pageProposals">;

function whoOf(t: PT, p: PageProposal, seen: LivePresence | undefined): string {
  const name = seen?.actor.name ?? p.actor.name ?? p.actor.id;
  const principal = seen?.actor.principal?.name ?? seen?.actor.principal?.id;
  const m = seen?.actor.mode ? t(`agents.modes.names.${seen.actor.mode}`) : undefined;
  if (principal && m) return t("pageProposals.agent.full", { name, principal, mode: m });
  if (m) return t("pageProposals.agent.mode", { name, mode: m });
  return name;
}

/** The agent of each proposal, from the room's (or the site lobby's, E9) presence and runs. */
export function useProposalAgent(
  room: Pick<LiveRoomState, "presence" | "runs">,
): (p: PageProposal) => ProposalAgent {
  const t = useT("pageProposals");
  const { presence, runs } = room;
  return useCallback(
    (p: PageProposal) => {
      const seen = presence.find((x) => x.actor.id === p.actor.id);
      const who = whoOf(t, p, seen);
      const label = p.runId ? runs.find((r) => r.runId === p.runId)?.label : undefined;
      const run = p.runId
        ? label
          ? t("pageProposals.agent.run", { label })
          : t("pageProposals.agent.runId", { id: p.runId })
        : undefined;
      return {
        who,
        ...(run ? { run } : {}),
        member: {
          id: p.actor.id,
          kind: "agent",
          color: seen?.actor.color ?? actorColor(p.actor.id),
          label: run ? t("pageProposals.agent.chip", { who, run }) : who,
        },
      };
    },
    [t, presence, runs],
  );
}
