/**
 * What a tool call's audit rows are about, beyond the call itself: the automation run and release
 * (RFC-0008 §5.1), a session run (RFC-0058 §6b.1), the channel and the node (RFC-0058 phase A,
 * `audit.channel`, `audit.node_kind`, `audit.node_id`). The node is filled only where the arguments name it without doubt; `seq` stays
 * unset until rooms sequence writes (RFC-0058 phases B and D).
 */
import type { AuditEntry, AuditNode } from "@cloudhal/agent-runtime";
import type { SessionRunRef } from "./live-actor.ts";
import type { RunContext } from "./schedules.ts";

/** Arguments that always name one kind of node, in the order they are read. */
const NODE_ARGS = [
  ["entryId", "entry"],
  ["pageId", "page"],
  ["termId", "term"],
] as const;

/** Tools that change the site node itself (its design, chrome, brand and theme settings). */
const SITE_TOOLS = new Set(["set_design", "set_chrome", "set_brand", "set_theme_settings"]);

/** Tools whose node is the one they create, read from the result. */
const CREATES: Readonly<Record<string, "entry" | "page">> = {
  create_entry: "entry",
  create_page: "page",
};

/** The node a call's arguments name, if they name exactly one. */
export function nodeOfArgs(tool: string, args: Record<string, unknown>): AuditNode | undefined {
  for (const [key, kind] of NODE_ARGS) {
    const id = args[key];
    if (typeof id === "string" && id) return { kind, id };
  }
  if (SITE_TOOLS.has(tool) && typeof args.siteId === "string" && args.siteId)
    return { kind: "site", id: args.siteId };
  return undefined;
}

/** The node a creating tool made (`create_entry`'s `entry.id`, `create_page`'s `page.id`). */
export function createdNode(tool: string, result: unknown): { node: AuditNode } | undefined {
  const kind = CREATES[tool];
  if (!kind || !result || typeof result !== "object") return undefined;
  const id = ((result as Record<string, unknown>)[kind] as { id?: unknown } | undefined)?.id;
  return typeof id === "string" && id ? { node: { kind, id } } : undefined;
}

/** The fields every audit row of one call shares, besides who called and what was asked. */
export function auditSubject(
  tool: string,
  args: Record<string, unknown>,
  run: RunContext | undefined,
  session?: SessionRunRef,
): Pick<AuditEntry, "channel" | "node" | "runId" | "automationId" | "releaseId"> {
  const node = nodeOfArgs(tool, args);
  return {
    // An automation run's calls come from the scheduler; every other call from an MCP client.
    channel: run ? "schedule" : "mcp",
    ...(node ? { node } : {}),
    ...(run ? { runId: run.run.id, automationId: run.automation.id } : {}),
    // RFC-0058 §6b.1: a call attached to a session run (`runId`) names it.
    ...(session && !run ? { runId: session.runId } : {}),
    ...(typeof args.releaseId === "string" ? { releaseId: args.releaseId } : {}),
  };
}
