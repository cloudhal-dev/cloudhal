/**
 * The run review's gate and header (RFC-0058 E8, DESIGN.md §2as), from the site's lobby. The
 * review is on from the `coordination` level (the decision on #538); gating is cosmetic, the
 * server decides every call. The header names the run by its label while the lobby knows it (an
 * open run), else by its id, and its agent, whom it acts for and its mode while one of the run's
 * agents is present; a closed run's agent is named from its branches.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { liveAtLeast } from "../../lib/api/live.ts";
import type { LiveSnapshot } from "../../lib/live-client.ts";

/** `pending` until the lobby says the site's level (or that live is off). */
export type ReviewGate = "pending" | "on" | "off";

export function reviewGate(lobby: Pick<LiveSnapshot, "status" | "level">): ReviewGate {
  if (lobby.level !== undefined) return liveAtLeast(lobby.level, "coordination") ? "on" : "off";
  return lobby.status === "off" ? "off" : "pending";
}

export interface RunHeader {
  label?: string;
  agent?: string;
  principal?: string;
  mode?: NonNullable<LiveActor["mode"]>;
}

/**
 * What the lobby knows of `runId` and the runs its review covers (`scope`, the run and its child
 * runs); `agent` falls back to the branches' author.
 */
export function runHeader(
  lobby: Pick<LiveSnapshot, "runs" | "presence">,
  runId: string,
  o: { scope?: readonly string[] | undefined; agent?: string | undefined } = {},
): RunHeader {
  const covered = new Set([runId, ...(o.scope ?? [])]);
  const label = lobby.runs.find((r) => r.runId === runId)?.label;
  const actor = lobby.presence.find(
    (p) => p.actor.kind === "agent" && p.actor.runId !== undefined && covered.has(p.actor.runId),
  )?.actor;
  const agent = actor?.name ?? o.agent;
  const principal = actor?.principal?.name ?? actor?.principal?.id;
  return {
    ...(label ? { label } : {}),
    ...(agent ? { agent } : {}),
    ...(principal ? { principal } : {}),
    ...(actor?.mode ? { mode: actor.mode } : {}),
  };
}
