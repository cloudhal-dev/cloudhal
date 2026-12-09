/**
 * A live room's audit rows (RFC-0058 §4, §6a.3): one per op of a checkpoint, with the op's actor,
 * run and `seq`, anchored on the node's new hash in the checkpoint's own batch (hard rule 4), and
 * an error row for an op an outside write made inapplicable. An agent's call is `channel: "mcp"`
 * under its tool's name; a person's field set (phase C4a), page patch (C4b) and batch of body steps
 * (D3) are `channel: "studio"`, tools `field_set`, `page_patch` and `body_steps`.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import { BODY_STEPS_OP, FIELD_SET_OP, type LoggedOp, PAGE_PATCH_OP } from "@cloudhal/core-ts/live";
import type { SqlDriver } from "@cloudhal/storage";
import type { LiveNode } from "./live.ts";

/** The node a room's rows are about. */
export interface AuditTarget {
  siteId: string;
  node: LiveNode;
}

/** The run an op belongs to, if any. */
export const runOf = (op: LoggedOp) => op.run?.runId ?? op.actor.runId;

const STUDIO = new Set<string>([FIELD_SET_OP, PAGE_PATCH_OP, BODY_STEPS_OP]);

function auditOf(target: AuditTarget, op: LoggedOp) {
  const run = runOf(op);
  return {
    at: new Date(op.at).toISOString(),
    actor: op.writer.actor,
    siteId: target.siteId,
    tool: op.tool,
    decision: "allow" as const,
    ...(op.writer.mode ? { mode: op.writer.mode } : {}),
    ...(run ? { runId: run } : {}),
    node: { kind: target.node.kind, id: target.node.id },
    seq: op.seq,
    // People's field sets (C4a), page patches (C4b) and body steps (D3) came through Studio.
    channel: STUDIO.has(op.tool) ? ("studio" as const) : ("mcp" as const),
  };
}

/** One audit row per op, run only when the node's row holds `hash` (the checkpoint landed). */
export function anchoredAudit(target: AuditTarget, ops: readonly LoggedOp[], hash: string) {
  return ops.map((op) => {
    const { sql, params } = AuditLog.statement({
      ...auditOf(target, op),
      outcome: "ok",
      reason: "live checkpoint",
    });
    return {
      sql: `${sql.replace(" VALUES (", " SELECT ").slice(0, -1)} WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)`,
      params: [...params, target.node.id, hash],
    };
  });
}

/** The error row of an op an outside write left inapplicable. */
export async function auditDropped(
  sql: SqlDriver,
  target: AuditTarget,
  op: LoggedOp,
  e: unknown,
): Promise<void> {
  const reason = e instanceof Error ? e.message : String(e);
  await new AuditLog(sql).record({
    ...auditOf(target, op),
    outcome: "error",
    reason: `live room: an outside write changed what this op wrote, so it was not saved (${reason})`,
  });
}
