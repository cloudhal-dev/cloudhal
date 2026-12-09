/**
 * A live room's audit rows (RFC-0058 §4, §6a.3): one per op of a checkpoint, with the op's actor,
 * run and `seq`, anchored on the node's new hash in the checkpoint's own batch (hard rule 4), and
 * an error row for an op an outside write made inapplicable. An agent's call is `channel: "mcp"`
 * under its tool's name; a person's field set (phase C4a), page patch (C4b) and batch of body steps
 * (D3) are `channel: "studio"`, tools `field_set`, `page_patch` and `body_steps`. A recovery
 * revision's rows (D3b) say `live recovery`, and one more row, the room's (`live_recovery`), names
 * the actors whose ops it holds, when the refusals began and the last refusal.
 */
import { type AuditEntry, AuditLog } from "@cloudhal/agent-runtime";
import type { Actor } from "@cloudhal/core-contracts";
import { BODY_STEPS_OP, FIELD_SET_OP, type LoggedOp, PAGE_PATCH_OP } from "@cloudhal/core-ts/live";
import type { SqlDriver } from "@cloudhal/storage";
import type { LiveNode } from "./live.ts";
import type { Recovering } from "./live-room-recovery.ts";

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

/** The tool name of a recovery revision's own row (D3b). */
export const RECOVERY_TOOL = "live_recovery";

/** The row's INSERT, run only when the node's row holds `hash` (the checkpoint landed). */
function anchored(row: AuditEntry, target: AuditTarget, hash: string) {
  const { sql, params } = AuditLog.statement(row);
  return {
    sql: `${sql.replace(" VALUES (", " SELECT ").slice(0, -1)} WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)`,
    params: [...params, target.node.id, hash],
  };
}

/** One audit row per op, anchored on the checkpoint's new hash. */
export function anchoredAudit(target: AuditTarget, ops: readonly LoggedOp[], hash: string) {
  const reason = "live checkpoint";
  return ops.map((op) => anchored({ ...auditOf(target, op), outcome: "ok", reason }, target, hash));
}

/**
 * A recovery revision's rows (D3b), anchored like a checkpoint's: one per op (`live recovery`),
 * then the room's own, naming the actors whose ops it holds.
 */
export function recoveryAudit(
  target: AuditTarget,
  ops: readonly LoggedOp[],
  hash: string,
  r: Recovering,
) {
  const reason = "live recovery";
  const rows = ops.map((op) =>
    anchored({ ...auditOf(target, op), outcome: "ok", reason }, target, hash),
  );
  const actors = new Map<string, Actor>();
  for (const op of ops) actors.set(op.writer.actor.id, op.writer.actor);
  const since = new Date(r.since).toISOString();
  const row: AuditEntry = {
    at: new Date(r.at).toISOString(),
    actor: r.by,
    siteId: target.siteId,
    tool: RECOVERY_TOOL,
    decision: "allow",
    outcome: "ok",
    reason: `live recovery: checkpoints refused since ${since}, so the room saved the body without its checks; steps by ${[...actors.keys()].join(", ")}`,
    input: {
      since,
      version: r.version,
      actors: [...actors.values()].map((a) => ({ kind: a.kind, id: a.id, name: a.name })),
      ...(r.refusal ? { refusal: r.refusal } : {}),
    },
    node: { kind: target.node.kind, id: target.node.id },
    channel: "studio",
  };
  return [...rows, anchored(row, target, hash)];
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
