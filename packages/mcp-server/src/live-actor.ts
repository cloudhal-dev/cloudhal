/**
 * Who an agent's presence shows (RFC-0058 §1, §3): built from the credential the call came with,
 * never from its arguments. The name, a colour fixed per actor id, the person or automation it
 * acts for, its mode, its run, and the channel with the MCP client's name (`mcp Claude`).
 * Scheduled automations show like agents, with `kind: "system"` and the automation as principal
 * (RFC-0058 decision 5).
 */
import { effectiveMode, type Principal } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import { actorColor, type LiveRun } from "@cloudhal/core-ts/live";
import type { RunContext } from "./schedules.ts";

/** A session run a call is attached to (`open_run`'s, passed back as `runId`). */
export interface SessionRunRef {
  runId: string;
  siteId: string;
  parentRunId?: string;
  label?: string;
}

/** Control, bidi-override and isolate characters never reach a name another reader sees. */
const unsafe = (code: number): boolean =>
  code <= 0x1f ||
  code === 0x7f ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

/** Text an agent's client chose, made safe to show: plain, trimmed, at most `max` characters. */
export function plainLabel(text: string, max: number): string {
  let out = "";
  for (const ch of text.slice(0, max * 2)) out += unsafe(ch.charCodeAt(0)) ? " " : ch;
  const flat = out.trim();
  return flat.length > max ? flat.slice(0, max).trimEnd() : flat;
}

/** The channel and client: `mcp`, `mcp <client name>`, or `schedule` inside an automation run. */
export function clientOf(run: RunContext | undefined, clientName: string | undefined): string {
  if (run) return "schedule";
  const name = clientName ? plainLabel(clientName, 90) : "";
  return name ? `mcp ${name}` : "mcp";
}

/** The run a call belongs to, as rooms know it. */
export function liveRunOf(
  run: RunContext | undefined,
  session: SessionRunRef | undefined,
): LiveRun | undefined {
  if (session)
    return {
      runId: session.runId,
      ...(session.parentRunId ? { parentRunId: session.parentRunId } : {}),
      ...(session.label ? { label: session.label } : {}),
    };
  if (!run) return undefined;
  const label = plainLabel(run.automation.name, 200);
  return { runId: run.run.id, ...(label ? { label } : {}) };
}

/**
 * The actor a call's presence shows, or nothing for a caller that is not an agent (people appear
 * through Studio's rooms, not through tool calls).
 */
export function liveActor(
  principal: Principal,
  input: { run?: RunContext | undefined; session?: SessionRunRef | undefined; client: string },
): LiveActor | undefined {
  const { actor } = principal;
  if (actor.kind !== "agent") return undefined;
  const run = input.run;
  const name = plainLabel(actor.name ?? "", 200) || actor.id;
  const mode = effectiveMode(principal);
  const runId = input.session?.runId ?? run?.run.id;
  const acting = run
    ? { kind: "system" as const, id: run.automation.id, name: plainLabel(run.automation.name, 200) }
    : principal.person
      ? {
          kind: "human" as const,
          id: principal.person.id,
          ...(principal.person.name ? { name: plainLabel(principal.person.name, 200) } : {}),
        }
      : undefined;
  return {
    kind: run ? "system" : "agent",
    id: actor.id,
    name,
    color: actorColor(actor.id),
    ...(acting ? { principal: acting } : {}),
    ...(runId ? { runId } : {}),
    ...(mode ? { mode } : {}),
    client: input.client,
  };
}
