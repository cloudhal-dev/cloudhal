/**
 * A room's checkpoint as one store write (RFC-0058 §4, §6a.3): the node with every op since the
 * last checkpoint, `keepIndex` (the ids and provenance the ops gave blocks) and one audit row per
 * op anchored on the new hash in the same batch (hard rule 4). The store's writer runs its checks
 * once more as a backstop.
 *
 * A live body whose checkpoints the store has refused for an hour (`RoomBody.recovering`, phase
 * D3b) goes as a recovery revision instead: the same CAS through `writeRecoveryRevision`, which
 * skips the body's checks and keeps its caps, with the recovery's audit rows. This module is the
 * only caller of `writeRecoveryRevision` (`@cloudhal/core-ts`'s `test/recovery-write.test.ts`).
 */
import type { SiteGraphStore } from "@cloudhal/core-ts";
import { BODY_STEPS_OP, type LoggedOp, writeRecoveryRevision } from "@cloudhal/core-ts/live";
import { type AuditTarget, anchoredAudit, recoveryAudit } from "./live-room-audit.ts";
import type { RoomBody } from "./live-room-body.ts";
import type { HeldNode } from "./live-room-graph.ts";

export interface CheckpointWrite {
  store: SiteGraphStore;
  held: HeldNode;
  /** The ops since the last checkpoint, at least one. */
  ops: readonly LoggedOp[];
  body: RoomBody;
  target: AuditTarget;
}

/** Writes the checkpoint (see the module comment); the node as stored. Throws as the store does. */
export async function storeCheckpoint(c: CheckpointWrite): Promise<HeldNode> {
  const { store, held, ops, target } = c;
  const last = ops.at(-1);
  if (!last) throw new Error("a checkpoint holds at least one op");
  const live = ops.some((op) => op.tool === BODY_STEPS_OP || op.body !== undefined);
  const writer = { actor: last.writer.actor, via: live ? ("live" as const) : ("mcp" as const) };
  const options = {
    keepIndex: true,
    writer,
    anchored: (hash: string) => anchoredAudit(target, ops, hash),
  };
  if (held.kind === "page")
    return { kind: "page", node: await store.updatePage(held.node, options) };
  const entry = await c.body.checkpointEntry(held.node, last.seq);
  const recovering = c.body.recovering;
  if (!recovering) return { kind: "entry", node: await store.updateContentEntry(entry, options) };
  const anchored = (hash: string) => recoveryAudit(target, ops, hash, recovering);
  return { kind: "entry", node: await writeRecoveryRevision(store, entry, { writer, anchored }) };
}
