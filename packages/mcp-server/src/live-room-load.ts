/**
 * What a live room reads from the store when it loads its node (RFC-0058 §6a.3, §9): the node
 * itself, where its log numbers on from (the node's highest audit `seq`), and whether a checkpoint
 * in flight when the room stopped landed (its audit rows are in its batch).
 */
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import type { SiteGraphStore } from "@cloudhal/core-ts";
import type { SqlDriver } from "@cloudhal/storage";
import { ToolError } from "./common.ts";
import type { AuditTarget } from "./live-room-audit.ts";
import type { HeldNode } from "./live-room-graph.ts";

/** The room's node from the store; `not_found` when it is gone or another site's. */
export async function loadHeld(store: SiteGraphStore, target: AuditTarget): Promise<HeldNode> {
  const { kind, id } = target.node;
  const node =
    kind === "entry"
      ? await store.getContentEntry(id)
      : kind === "page"
        ? await store.getPage(id)
        : undefined;
  if (!node || node.siteId !== target.siteId)
    throw new ToolError("not_found", `${kind} ${id} not found`);
  return kind === "entry"
    ? { kind: "entry", node: node as ContentEntry }
    : { kind: "page", node: node as Page };
}

/** The node's highest `seq` in the audit log: a room with no log numbers after it. */
export async function seqBase(sql: SqlDriver, target: AuditTarget): Promise<number> {
  const row = await sql.get<{ seq: number | null }>(
    "SELECT MAX(seq) AS seq FROM audit WHERE site_id = ? AND node_kind = ? AND node_id = ?",
    [target.siteId, target.node.kind, target.node.id],
  );
  return row?.seq ?? 0;
}

/** Whether the checkpoint through `seq` reached the store: its audit rows are in its batch. */
export async function landed(sql: SqlDriver, target: AuditTarget, seq: number): Promise<boolean> {
  const row = await sql.get<{ one: number }>(
    "SELECT 1 AS one FROM audit WHERE site_id = ? AND node_kind = ? AND node_id = ? AND seq = ? LIMIT 1",
    [target.siteId, target.node.kind, target.node.id, seq],
  );
  return row !== undefined;
}
