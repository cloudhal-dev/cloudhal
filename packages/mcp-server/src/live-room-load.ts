/**
 * What a live room reads from the store when it loads its node (RFC-0058 §6a.3, §9): the node
 * itself, where its log numbers on from (the node's highest audit `seq`), and whether a checkpoint
 * in flight when the room stopped landed (its audit rows are in its batch).
 */
import type { ContentEntry, LiveActor, Page } from "@cloudhal/core-contracts";
import type { SiteGraphStore } from "@cloudhal/core-ts";
import { type LoggedOp, type RoomWriteAnswer, WRITE_ANSWERS_KEPT } from "@cloudhal/core-ts/live";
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

/**
 * An applied write's answer once its op is durable: `pending` until a checkpoint stored it; then
 * its `rev` (and node) the committed ones, from the room's held node.
 */
export function appliedAnswer(
  applied: { seq: number; result: Record<string, unknown> },
  checkpointedSeq: number,
  held: HeldNode | undefined,
): RoomWriteAnswer {
  const pending = applied.seq > checkpointedSeq;
  const result = pending || !held ? applied.result : { ...applied.result };
  if (!pending && held) {
    if (typeof result.rev === "number") result.rev = held.node.rev;
    if (held.kind === "entry" && typeof result.entry === "object") result.entry = held.node;
    if (held.kind === "page" && typeof result.page === "object") result.page = held.node;
  }
  return { status: "applied", seq: applied.seq, pending, result, notices: [] };
}

/** Each actor whose ops wait for a checkpoint, once. */
export function actorsOf(ops: readonly LoggedOp[]): LiveActor[] {
  const seen = new Map<string, LiveActor>();
  for (const op of ops) seen.set(op.actor.id, op.actor);
  return [...seen.values()];
}

/** Remembers `value` under `key`, forgetting the oldest past `WRITE_ANSWERS_KEPT`. */
export function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value);
  if (map.size > WRITE_ANSWERS_KEPT) {
    const [oldest] = map.keys();
    if (oldest !== undefined) map.delete(oldest);
  }
}
