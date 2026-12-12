/**
 * An editor's live activity (RFC-0058 §6, §8; phase B6), beside the room's presence while the site
 * coordinates: a `LivePanel` with the agents grouped by run ("23 agents · Translation run"), each
 * run's **Stop** for its own person and editors and above (confirmed: it stops the run and its
 * child runs), and the node's claims, who holds what and why, with **Release** for the holder and
 * **Take over** for editors and above. Nothing below `coordination`. With `follow` (the article
 * editor, phase E2; the page editor, phase E3) a run's chip is its first agent with somewhere to
 * go, and pressing it closes the panel and goes there. Each run's row links to its review (E8).
 */
import type { LiveClaim, LivePresence } from "@cloudhal/core-contracts";
import {
  Button,
  LiveList,
  LiveListRow,
  LivePanel,
  LivePanelSection,
  PresenceChip,
} from "@cloudhal/ui";
import { Pulse } from "@phosphor-icons/react";
import { useState } from "react";
import { initials } from "../../lib/initials.ts";
import { nowRows, others, type RunRow } from "../../lib/live-presence.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { ReviewRunLink } from "../run-review/ReviewRunLink.tsx";
import { useMe } from "../useMe.ts";
import { coordinating, editorOrAbove, mayStop, scopeText } from "./live-words.ts";
import type { FollowChips } from "./useFollow.ts";
import { useStopRun, useTakeOver } from "./useLiveControls.ts";
import { followMemberOf, memberOf, type PresenceT, usePresenceWords } from "./usePresenceWords.ts";

export function RoomActivity({
  room,
  follow,
}: {
  room: LiveRoomState;
  follow?: FollowChips | undefined;
}) {
  const self = useMe().data?.actor.id;
  if (!coordinating(room) || self === undefined) return null;
  return <RoomActivityShown room={room} self={self} follow={follow} />;
}

const runLabel = (t: PresenceT, run: RunRow) =>
  run.label ?? t("presence.now.run", { id: run.runId });

function RoomActivityShown({
  room,
  self,
  follow,
}: {
  room: LiveRoomState;
  self: string;
  follow: FollowChips | undefined;
}) {
  const { t } = usePresenceWords();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState<RunRow>();
  const stop = useStopRun(room);
  const { runs } = nowRows(others(room.presence, self), room.runs);
  const agents = runs.reduce((n, run) => n + run.agents.length, 0);
  const text = t("presence.panel.trigger", { claims: room.claims.length, agents });
  if (runs.length === 0 && room.claims.length === 0) return null;
  return (
    <>
      <LivePanel
        text={text}
        label={t("presence.panel.label", { summary: text })}
        icon={<Pulse size={16} />}
        title={t("presence.panel.title")}
        open={open}
        onOpenChange={setOpen}
      >
        {runs.length > 0 && (
          <LivePanelSection title={t("presence.panel.runs")}>
            <LiveList label={t("presence.panel.runs")}>
              {runs.map((run) => (
                <RunItem
                  key={run.runId}
                  siteId={room.siteId}
                  run={run}
                  follow={follow}
                  onFollow={(actorId) => {
                    setOpen(false);
                    follow?.go(actorId);
                  }}
                  onStop={() => {
                    setOpen(false);
                    stop.reset();
                    setStopping(run);
                  }}
                />
              ))}
            </LiveList>
          </LivePanelSection>
        )}
        {room.claims.length > 0 && (
          <LivePanelSection title={t("presence.panel.claims")}>
            <LiveList label={t("presence.panel.claims")}>
              {room.claims.map((claim) => (
                <ClaimItem key={claim.id} room={room} claim={claim} self={self} />
              ))}
            </LiveList>
          </LivePanelSection>
        )}
      </LivePanel>
      <ConfirmDialog
        open={stopping !== undefined}
        onOpenChange={(next) => {
          if (!next) setStopping(undefined);
        }}
        title={t("presence.runs.confirmTitle")}
        description={t("presence.runs.confirmDescription", {
          label: stopping ? runLabel(t, stopping) : "",
        })}
        confirmLabel={t("presence.runs.confirm")}
        busy={stop.isPending}
        error={stop.error ?? undefined}
        onConfirm={() => {
          if (stopping) stop.mutate(stopping.runId, { onSuccess: () => setStopping(undefined) });
        }}
      />
    </>
  );
}

/** The agent a run's chip shows: with Follow on, the first one with somewhere to go. */
function leadAgent(run: RunRow, follow: FollowChips | undefined) {
  const going = follow?.on ? run.agents.find((p) => follow.target(p.actor.id)) : undefined;
  return going ?? run.agents[0];
}

/** A run's chip: its lead agent, a button with Follow on when it has somewhere to go. */
function RunChip({
  agent,
  follow,
  onFollow,
}: {
  agent: LivePresence;
  follow: FollowChips | undefined;
  onFollow: (actorId: string) => void;
}) {
  const { t } = usePresenceWords();
  const member = memberOf(t, agent);
  if (!follow?.on) return <PresenceChip size="sm" member={member} />;
  const id = agent.actor.id;
  const going = follow.target(id) !== undefined;
  return (
    <PresenceChip
      size="sm"
      member={followMemberOf(t, member, follow.state(id))}
      {...(going ? { onSelect: () => onFollow(id) } : {})}
    />
  );
}

/** A run: its lead agent's chip, how many agents, whom they act for, Review run (E8) and Stop. */
function RunItem({
  siteId,
  run,
  follow,
  onFollow,
  onStop,
}: {
  siteId: string;
  run: RunRow;
  follow: FollowChips | undefined;
  onFollow: (actorId: string) => void;
  onStop: () => void;
}) {
  const { t } = usePresenceWords();
  const me = useMe().data;
  const first = leadAgent(run, follow);
  const label = runLabel(t, run);
  const principal = first?.actor.principal?.name ?? first?.actor.principal?.id;
  const mode = first?.actor.mode ? t(`agents.modes.names.${first.actor.mode}`) : "";
  return (
    <LiveListRow
      data-live-run={run.runId}
      lead={first ? <RunChip agent={first} follow={follow} onFollow={onFollow} /> : undefined}
      title={t("presence.runs.title", { count: run.agents.length, label })}
      detail={principal ? t("presence.runs.for", { principal, mode }) : undefined}
      actions={
        <>
          <ReviewRunLink siteId={siteId} runId={run.runId} label={label} />
          {mayStop(me, run.agents) && (
            <Button
              variant="secondary-destructive"
              size="sm"
              aria-label={t("presence.runs.stopLabel", { label })}
              onClick={onStop}
            >
              {t("presence.runs.stop")}
            </Button>
          )}
        </>
      }
    />
  );
}

/** A claim: its holder, the intent, where and how; Release (holder) and Take over (editor+). */
function ClaimItem({ room, claim, self }: { room: LiveRoomState; claim: LiveClaim; self: string }) {
  const { t } = usePresenceWords();
  const me = useMe().data;
  const takeOver = useTakeOver(room);
  const mine = claim.actor.kind === "human" && claim.actor.id === self;
  const agent = claim.actor.kind === "agent";
  const canTake = !mine && room.access !== "view" && editorOrAbove(me);
  return (
    <LiveListRow
      data-live-claim={claim.id}
      lead={
        <PresenceChip
          size="sm"
          member={{
            id: claim.actor.id,
            kind: agent ? "agent" : "person",
            ...(agent ? {} : { initials: initials(claim.actor.name) }),
            color: claim.actor.color,
            label: mine ? t("presence.claims.you") : claim.actor.name,
          }}
        />
      }
      title={claim.intent}
      detail={t("presence.claims.detail", {
        name: mine ? t("presence.claims.you") : claim.actor.name,
        mode: claim.mode,
        where: scopeText(t, claim.scope),
      })}
      actions={
        mine ? (
          <Button
            variant="secondary"
            size="sm"
            aria-label={t("presence.claims.releaseLabel", { intent: claim.intent })}
            onClick={() => room.release(claim.id)}
          >
            {t("presence.claims.release")}
          </Button>
        ) : canTake ? (
          <Button
            variant="secondary"
            size="sm"
            loading={takeOver.isPending}
            aria-label={t("presence.claims.takeOverLabel", { intent: claim.intent })}
            onClick={() => takeOver.mutate(claim.id)}
          >
            {t("presence.claims.takeOver")}
          </Button>
        ) : undefined
      }
    />
  );
}
