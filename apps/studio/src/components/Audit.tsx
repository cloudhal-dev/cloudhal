import type { Actor, AuditChannel } from "@cloudhal/core-contracts";
import {
  ActorBadge,
  Badge,
  DecisionBadge,
  OutcomeBadge,
  Text,
  Tooltip,
  TransitionArrow,
} from "@cloudhal/ui";
import { Robot } from "@phosphor-icons/react";
import { useCallback } from "react";
import { useT } from "../i18n/index.tsx";
import { eventLabelKey, isKnownTool, requestedByAgent } from "../lib/activity.ts";
import { isAutoApproved } from "../lib/agents.ts";
import type {
  AgentMode,
  AuditDecision,
  AuditElevation,
  AuditOutcome,
  AuditRow,
  Role,
} from "../lib/api.ts";
import { AutoApprovedBadge, ModeBadge } from "./AgentModes.tsx";
import { RoleBadge } from "./Roles.tsx";

/**
 * Human-readable label for an MCP tool name ("update_page" → "Update page") or a person's action
 * on an agent key ("agent-key.elevate" → "Elevate agent key"), or a system event ("site.build");
 * unknown tools pass through.
 */
export function useToolLabel() {
  const t = useT();
  return useCallback(
    (tool: string) => {
      if (isKnownTool(tool)) return t(`tools.${tool}`);
      const key = eventLabelKey(tool);
      return key ? t(`tools.${key}`) : tool;
    },
    [t],
  );
}

export function Decision({ decision }: { decision: AuditDecision }) {
  const t = useT();
  return <DecisionBadge decision={decision} label={t(`activity.decisions.${decision}`)} />;
}

/** The decision, plus "Auto-approved" when an `auto`-mode publish went live without a person. */
export function DecisionCell({
  row,
  align = "start",
}: {
  row: Pick<AuditRow, "decision" | "reason">;
  align?: "start" | "end";
}) {
  return (
    <div
      className={
        align === "end"
          ? "flex flex-wrap items-center justify-end gap-1.5"
          : "flex flex-wrap items-center gap-1.5"
      }
    >
      <Decision decision={row.decision} />
      {isAutoApproved(row) && <AutoApprovedBadge row={row} />}
    </div>
  );
}

export function Outcome({ outcome }: { outcome: AuditOutcome | undefined }) {
  const t = useT();
  if (!outcome) {
    return (
      <Text variant="secondary" as="span">
        —
      </Text>
    );
  }
  return <OutcomeBadge outcome={outcome} label={t(`activity.outcomes.${outcome}`)} />;
}

/**
 * Actor kind badge + display name (falls back to the id); for agents, the mode the call ran under
 * as a subtle badge (ADR-0015), with a timer marker when that mode was a time-boxed elevation
 * (ADR-0016).
 */
export function ActorCell({
  actor,
  mode,
  elevation,
  role,
}: {
  actor: Actor;
  mode?: AgentMode | undefined;
  elevation?: AuditElevation | undefined;
  /** A person's staff role (RFC-0005 §10.3: Approvals and Activity show it next to the name). */
  role?: Role | undefined;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ActorBadge kind={actor.kind} label={t(`activity.kinds.${actor.kind}`)} />
      <Text as="span" truncate>
        {actor.name ?? actor.id}
      </Text>
      {mode && actor.kind === "agent" && <ModeBadge mode={mode} subtle elevation={elevation} />}
      {role && actor.kind === "human" && <RoleBadge value={role} />}
    </div>
  );
}

/**
 * An `agent-key.elevate` event (ADR-0016): "Edits → Auto" with the timer marker, and "Requested by
 * the agent" when the person granted an agent's own request from Approvals. Nothing otherwise.
 */
export function ElevationGrant({
  row,
}: {
  row: Pick<AuditRow, "tool" | "reason" | "mode" | "elevation">;
}) {
  const t = useT();
  if (row.tool !== "agent-key.elevate" || !row.elevation || !row.mode) return null;
  const requested = requestedByAgent(row);
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-elevation-grant={row.mode}
      data-requested={requested ? "true" : undefined}
    >
      <span className="flex items-center gap-1.5 whitespace-nowrap">
        <ModeBadge mode={row.elevation.from} subtle />
        <TransitionArrow size={12} />
        <ModeBadge mode={row.mode} subtle elevation={row.elevation} />
      </span>
      {requested && (
        <span className="inline-flex">
          <Tooltip content={t("activity.requestedByAgentHint")}>
            <Badge variant="outline" icon={<Robot />}>
              {t("activity.requestedByAgent")}
            </Badge>
          </Tooltip>
        </span>
      )}
    </div>
  );
}

/**
 * Tool label with the raw MCP name underneath, so both people and developers can scan it. With the
 * audit `row`, an elevation grant also shows which mode it granted (`ElevationGrant`).
 */
export function ToolCell({
  tool,
  row,
}: {
  tool: string;
  row?: Pick<AuditRow, "tool" | "reason" | "mode" | "elevation"> | undefined;
}) {
  const label = useToolLabel();
  return (
    <div className="grid justify-items-start gap-0.5">
      <Text bold as="span">
        {label(tool)}
      </Text>
      <Text variant="mono-secondary" as="span">
        {tool}
      </Text>
      {row?.tool === "agent-key.elevate" && row.elevation && (
        <span className="pt-1">
          <ElevationGrant row={row} />
        </span>
      )}
    </div>
  );
}

/**
 * How the call came in (RFC-0061 §5): "Studio session", "REST API", "MCP", "Schedule", "CLI", or
 * "Not recorded" on rows written before channels were recorded. Plain text on purpose: no channel
 * is flagged or coloured, since none of them is suspect by itself.
 */
export function ChannelCell({ channel }: { channel: AuditChannel | undefined }) {
  const t = useT();
  return (
    <Text variant={channel ? "body" : "secondary"} as="span">
      {t(channel ? `activity.channels.${channel}` : "activity.channels.none")}
    </Text>
  );
}

/**
 * The detail dialog's channel: the label, and for `studio` the one line owners need to read it
 * right: a session is a person's browser, and software running in it holds the same session.
 */
export function ChannelDetail({ channel }: { channel: AuditChannel | undefined }) {
  const t = useT();
  return (
    <div className="grid gap-1" data-testid="activity-channel">
      <ChannelCell channel={channel} />
      {channel === "studio" && (
        <Text variant="secondary" size="sm">
          {t("activity.detail.studioChannelHint")}
        </Text>
      )}
    </div>
  );
}
