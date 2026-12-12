/**
 * One page proposal in the proposals card (RFC-0058 §6, phase C6b, DESIGN.md §2an): the agent's
 * chip (who, for whom, mode, run), how the room filed it, its parts as a `Checkbox.Group` (each
 * with its change), the parts that no longer apply named below, the result in the preview column,
 * and Reject and Accept ("Accept all", or "Accept 2 of 3": unticked parts are rejected). A run's
 * proposal links from its run badge to the run review (RFC-0058 E9), where the whole run is decided
 * part by part.
 */
import { Badge, Button, Checkbox, InsetPanel, PresenceChip, Text, Tooltip } from "@cloudhal/ui";
import { Eye, EyeSlash } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { listOf, useT } from "../../i18n/index.tsx";
import type { PageProposalItem } from "../../lib/api.ts";
import type { ProposalMark } from "../../lib/page-proposal-marks.ts";
import { RelativeTime } from "../RelativeTime.tsx";
import { ReviewRunLink } from "../run-review/ReviewRunLink.tsx";
import type { ProposalAgent } from "./agent.ts";
import type { MarkContext } from "./ProposalMarks.tsx";
import type { ProposalPreviewing } from "./usePageProposals.ts";

export interface ProposalPanelProps {
  item: PageProposalItem;
  marks: readonly ProposalMark[];
  ctx: MarkContext;
  /** The editor has unsaved changes an accept would write over. */
  dirty: boolean;
  readOnly: boolean;
  busy: boolean;
  previewing: ProposalPreviewing | undefined;
  onPreview: (p: ProposalPreviewing | undefined) => void;
  /** `components`: the chosen parts, when not all of them. */
  onDecide: (accept: boolean, components?: string[]) => void;
}

export function ProposalPanel({
  item,
  marks,
  ctx,
  dirty,
  readOnly,
  busy,
  previewing,
  onPreview,
  onDecide,
}: ProposalPanelProps) {
  const t = useT("pageProposals");
  const { proposal, problem } = item;
  const agent = ctx.agentOf(proposal.id);
  const open = useMemo(() => marks.filter((m) => m.change !== "stale"), [marks]);
  const stale = marks.filter((m) => m.change === "stale");
  const [chosen, setChosen] = useState<readonly string[]>(() => open.map((m) => m.id));
  const seen = useRef(new Set(chosen));
  // Parts that stop applying leave the choice; parts a run adds since come in ticked.
  useEffect(() => {
    const ids = open.map((m) => m.id);
    const fresh = ids.filter((id) => !seen.current.has(id));
    for (const id of fresh) seen.current.add(id);
    setChosen((c) => {
      const next = ids.filter((id) => c.includes(id) || fresh.includes(id));
      return next.length === c.length && next.every((id, i) => id === c[i]) ? c : next;
    });
  }, [open]);
  const some = chosen.length < open.length;
  const components = some ? [...chosen] : undefined;
  const shown = previewing?.proposalId === proposal.id;
  const choiceKey = chosen.join(" ");
  // The preview follows the choice (`choiceKey` stands for `chosen`).
  useEffect(() => {
    if (shown) onPreview({ proposalId: proposal.id, ...(components ? { components } : {}) });
  }, [shown, choiceKey]);
  const none = problem !== undefined || open.length === 0;
  const blocked = dirty || none || chosen.length === 0;
  return (
    <div data-page-proposal={proposal.id}>
      <InsetPanel>
        <div className="grid min-w-0 gap-3">
          <ProposalHeader item={item} agent={agent} none={none} />
          {none ? (
            <Text variant="secondary" size="sm">
              {t("pageProposals.outOfDateHint")}
            </Text>
          ) : (
            <Checkbox.Group
              legend={t("pageProposals.parts")}
              value={[...chosen]}
              allValues={open.map((m) => m.id)}
              disabled={busy || readOnly}
              onValueChange={(v: string[]) =>
                setChosen(open.map((m) => m.id).filter((id) => v.includes(id)))
              }
            >
              {open.map((m) => (
                <Checkbox.Item
                  key={m.id}
                  value={m.id}
                  label={t("pageProposals.part", {
                    change: m.change === "stale" ? "changed" : m.change,
                    part: ctx.nameOf(m),
                  })}
                />
              ))}
            </Checkbox.Group>
          )}
          {!none && stale.length > 0 && (
            <div className="grid gap-1.5" data-proposal-stale="">
              <span className="inline-flex">
                <Badge variant="warning">{t("pageProposals.staleTitle")}</Badge>
              </span>
              <Text variant="secondary" size="sm">
                {t("pageProposals.stale", { parts: listOf(stale.map((m) => ctx.nameOf(m))) })}
              </Text>
            </div>
          )}
          {!none && chosen.length === 0 && (
            <Text variant="secondary" size="sm">
              {t("pageProposals.chooseRequired")}
            </Text>
          )}
          {proposal.runId && !readOnly && (
            <Text variant="secondary" size="sm">
              {t("pageProposals.runHint")}
            </Text>
          )}
          {!readOnly && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {dirty && (
                <Text variant="secondary" size="sm">
                  {t("pageProposals.saveFirst")}
                </Text>
              )}
              {!none && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={shown ? <EyeSlash /> : <Eye />}
                  aria-pressed={shown}
                  disabled={chosen.length === 0}
                  onClick={() =>
                    onPreview(
                      shown
                        ? undefined
                        : { proposalId: proposal.id, ...(components ? { components } : {}) },
                    )
                  }
                >
                  {shown ? t("pageProposals.previewHide") : t("pageProposals.preview")}
                </Button>
              )}
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => onDecide(false)}>
                {t("pageProposals.reject")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={blocked}
                loading={busy}
                onClick={() => onDecide(true, components)}
              >
                {some
                  ? t("pageProposals.acceptSome", { count: chosen.length, total: open.length })
                  : t("pageProposals.acceptAll")}
              </Button>
            </div>
          )}
        </div>
      </InsetPanel>
    </div>
  );
}

/**
 * Who filed the proposal, its run (linked to the run review, E9), how it landed, when, and whether
 * it is out of date.
 */
function ProposalHeader({
  item,
  agent,
  none,
}: {
  item: PageProposalItem;
  agent: ProposalAgent | undefined;
  none: boolean;
}) {
  const t = useT("pageProposals");
  const { proposal } = item;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {agent && <PresenceChip member={agent.member} size="sm" />}
      <Text bold size="sm" as="span">
        {agent?.who ?? proposal.actor.name ?? proposal.actor.id}
      </Text>
      {agent?.run && <Badge variant="secondary">{agent.run}</Badge>}
      {proposal.runId && (
        <ReviewRunLink siteId={proposal.siteId} runId={proposal.runId} label={proposal.runId} />
      )}
      <Tooltip content={t("pageProposals.landingHint", { landing: proposal.landing })}>
        <span className="inline-flex">
          <Badge variant="outline">
            {t("pageProposals.landing", { landing: proposal.landing })}
          </Badge>
        </span>
      </Tooltip>
      <RelativeTime iso={proposal.createdAt} />
      {none && <Badge variant="warning">{t("pageProposals.outOfDate")}</Badge>}
    </div>
  );
}
