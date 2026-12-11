/**
 * #579 (RFC-0058 phase A): the audit row of a content save over REST, so "who touched this node,
 * through what" is one query (`AuditLog.list({ siteId, node })`) whether the change came from an
 * agent over MCP or a person in Studio. The row names the node and the tool an agent calls for the
 * same change (`update_entry`, `set_menu`, …; Studio's Activity labels them), or the operation the
 * write's snapshot is labelled with where no tool matches (`create_menu`). The request's log
 * fills `channel` (`studio` for a person's session, `rest` for a key or a token,
 * `audit-channel.ts`). `input` holds ids and revisions only, never the content saved.
 */
import type { AuditNode } from "@cloudhal/agent-runtime";
import type { Context } from "hono";
import type { Env } from "./context.ts";
import { actorOf } from "./governance.ts";

export interface ContentSave {
  siteId: string;
  /** The MCP tool that makes the same change (else the snapshot label's operation). */
  tool: string;
  node: AuditNode;
  input?: Record<string, unknown> | undefined;
  /** The snapshot the save took, where it takes one (menus, terms). */
  snapshotId?: string | undefined;
}

/** Records one allowed, finished content save on the request's audit log (none: nothing). */
export async function auditSave(c: Context<Env>, save: ContentSave): Promise<void> {
  await c.get("audit")?.record({
    at: c.get("now")().toISOString(),
    actor: actorOf(c),
    siteId: save.siteId,
    tool: save.tool,
    decision: "allow",
    outcome: "ok",
    node: save.node,
    ...(save.input ? { input: save.input } : {}),
    ...(save.snapshotId ? { snapshotId: save.snapshotId } : {}),
  });
}
