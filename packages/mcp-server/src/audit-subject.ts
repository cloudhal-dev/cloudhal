/**
 * What a tool call's audit rows are about, beyond the call itself: the automation run and release
 * (RFC-0008 §5.1), a session run (RFC-0058 §6b.1), the channel and the node (RFC-0058 phase A,
 * `audit.channel`, `audit.node_kind`, `audit.node_id`). The node is filled where the arguments
 * name it without doubt, or (#579) once the store says what they name: a `nodeId` is an entry or a
 * page of the call's site, a menu tool's `key` names the site's menu with that key. `seq` stays
 * unset until rooms sequence writes (RFC-0058 phases B and D).
 */
import type { AuditEntry, AuditNode } from "@cloudhal/agent-runtime";
import type { SiteGraphStore } from "@cloudhal/core-ts";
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

/** Menu tools, addressed by the menu's `key` (RFC-0003). */
const MENU_TOOLS = new Set(["get_menu", "update_menu", "set_menu", "delete_menu"]);

type NodeReader = Pick<SiteGraphStore, "getContentEntry" | "getPage" | "getMenuByKey">;

/**
 * The node a call names by something only the store can place (#579): a `nodeId` (an entry, else
 * a page, of the call's site) or a menu tool's `key`. Nothing when it names none, names another
 * site's node, or the read fails: an audit row never fails a call.
 */
export async function storedNode(
  store: NodeReader,
  tool: string,
  args: Record<string, unknown>,
): Promise<AuditNode | undefined> {
  const siteId = args.siteId;
  if (typeof siteId !== "string" || !siteId) return undefined;
  try {
    if (MENU_TOOLS.has(tool) && typeof args.key === "string" && args.key) {
      const menu = await store.getMenuByKey(siteId, args.key);
      return menu ? { kind: "menu", id: menu.id } : undefined;
    }
    const id = args.nodeId;
    if (typeof id !== "string" || !id) return undefined;
    const entry = await store.getContentEntry(id);
    if (entry) return entry.siteId === siteId ? { kind: "entry", id } : undefined;
    const page = await store.getPage(id);
    return page?.siteId === siteId ? { kind: "page", id } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The node a successful call's result names when its arguments did not: a created entry or page,
 * or the menu `set_menu`/`update_menu` made from a free key (`menu.id`).
 */
export function resultNode(tool: string, result: unknown): { node: AuditNode } | undefined {
  const created = createdNode(tool, result);
  if (created || (tool !== "set_menu" && tool !== "update_menu")) return created;
  const id = (result as { menu?: { id?: unknown } } | undefined)?.menu?.id;
  return typeof id === "string" && id ? { node: { kind: "menu", id } } : undefined;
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

/** `auditSubject`, with the node the store places when the arguments alone do not (#579). */
export async function auditSubjectOf(
  tool: string,
  args: Record<string, unknown>,
  ctx: { store: NodeReader; run?: RunContext | undefined; session?: SessionRunRef | undefined },
): Promise<ReturnType<typeof auditSubject>> {
  const subject = auditSubject(tool, args, ctx.run, ctx.session);
  if (subject.node) return subject;
  const node = await storedNode(ctx.store, tool, args);
  return node ? { ...subject, node } : subject;
}
