/**
 * RFC-0058 §6a.9's swarm invariants, judged from the swarm's ledger and the store at the end:
 * 1. **No op lost or duplicated.** Every applied op has exactly one audit row with its `seq`;
 *    no audit row has a `seq` no op was told (beyond ops whose answer a handoff made uncertain);
 *    every paragraph ends as its last applied op wrote it; no op was dropped at a checkpoint;
 *    every proposed op's proposal is stored, and no proposal was filed twice.
 * 2. **Queued claims granted in order.** On each hot paragraph, the grants people saw follow the
 *    order the room queued the requests in.
 * 3. **Every op attributed to its actor and run.** Each audit row names the op's agent and its
 *    session run.
 * 4. Nothing went unanswered: every write got an answer within the retry budget.
 * People's p95 op latency is judged by the caller. Pure.
 */
import type { Ledger, OpRecord } from "./ledger.ts";

export interface AuditRow {
  seq: number;
  actor_id: string;
  run_id: string | null;
  outcome: string;
}

export interface StoredEntry {
  entry: { body: { blocks?: { id: string; hash: string }[] } };
  audit: AuditRow[];
  proposals: { id: string; actor: string; status: string }[];
}

/** Hashes of the ops' texts, by text (the caller computes them: hashing is async). */
export type HashOf = (text: string) => string;

/** The ops the room answered `applied`, by the seq it told them. */
function appliedBySeq(ledger: Ledger, out: string[]): Map<number, OpRecord> {
  const applied = new Map<number, OpRecord>();
  for (const op of ledger.ops) {
    if (op.landing !== "applied" || op.seq === undefined) continue;
    const other = applied.get(op.seq);
    if (other && other.requestId !== op.requestId)
      out.push(`seq ${op.seq} was told to two ops (${other.requestId}, ${op.requestId})`);
    applied.set(op.seq, op);
  }
  return applied;
}

function rowsBySeq(stored: StoredEntry): Map<number, AuditRow[]> {
  const rows = new Map<number, AuditRow[]>();
  for (const row of stored.audit) rows.set(row.seq, [...(rows.get(row.seq) ?? []), row]);
  return rows;
}

/** Every applied op has exactly one `ok` row naming its actor and run. */
function checkApplied(seq: number, op: OpRecord, found: AuditRow[], out: string[]): void {
  const ok = found.filter((r) => r.outcome === "ok");
  if (ok.length === 0) out.push(`lost: ${op.requestId} (seq ${seq}) has no audit row`);
  if (ok.length > 1) out.push(`duplicated: seq ${seq} has ${ok.length} audit rows`);
  for (const r of ok) {
    if (r.actor_id !== op.actorId)
      out.push(`seq ${seq}: audited as ${r.actor_id}, written by ${op.actorId}`);
    if ((r.run_id ?? undefined) !== op.runId)
      out.push(`seq ${seq}: audited in run ${r.run_id}, written in ${op.runId}`);
  }
}

interface Unclaimed {
  ledger: Ledger;
  uncertain: Map<string, number>;
  out: string[];
}

/** A row no answer named: allowed once per op whose answer was lost, by that actor, in one of its runs. */
function checkUnclaimed(seq: number, r: AuditRow, u: Unclaimed): void {
  const left = u.uncertain.get(r.actor_id) ?? 0;
  if (left === 0) u.out.push(`duplicated or unknown: seq ${seq} by ${r.actor_id}`);
  else u.uncertain.set(r.actor_id, left - 1);
  if (!u.ledger.agentIds.has(r.actor_id)) u.out.push(`seq ${seq} by an actor outside the swarm`);
  else if (!r.run_id || !u.ledger.runsOf.get(r.actor_id)?.has(r.run_id))
    u.out.push(`seq ${seq}: run ${r.run_id} is not ${r.actor_id}'s`);
}

function checkAudit(ledger: Ledger, stored: StoredEntry, out: string[]): void {
  const applied = appliedBySeq(ledger, out);
  const rows = rowsBySeq(stored);
  for (const [seq, op] of applied) checkApplied(seq, op, rows.get(seq) ?? [], out);
  const uncertain = new Map<string, number>();
  for (const op of ledger.ops)
    if (op.landing === "uncertain") uncertain.set(op.actorId, (uncertain.get(op.actorId) ?? 0) + 1);
  const u: Unclaimed = { ledger, uncertain, out };
  for (const [seq, found] of rows) {
    for (const r of found)
      if (r.outcome !== "ok") out.push(`seq ${seq} (${r.actor_id}) was dropped at a checkpoint`);
    if (applied.has(seq)) continue;
    for (const r of found) if (r.outcome === "ok") checkUnclaimed(seq, r, u);
  }
}

function checkBlocks(ledger: Ledger, stored: StoredEntry, hashOf: HashOf, out: string[]): void {
  const finals = new Map((stored.entry.body.blocks ?? []).map((b) => [b.id, b.hash]));
  const byBlock = new Map<string, OpRecord[]>();
  for (const op of ledger.ops) byBlock.set(op.block, [...(byBlock.get(op.block) ?? []), op]);
  for (const [block, ops] of byBlock) {
    const final = finals.get(block);
    if (final === undefined) {
      out.push(`block ${block} is gone`);
      continue;
    }
    const applied = ops
      .filter((o) => o.landing === "applied")
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const last = applied.at(-1);
    const expected = new Set<string>();
    expected.add(last ? hashOf(last.text) : (ledger.seedHashes.get(block) ?? ""));
    for (const o of ops)
      if (o.landing === "uncertain" && (!last || o.sentAt > last.sentAt))
        expected.add(hashOf(o.text));
    if (!expected.has(final))
      out.push(
        `block ${block}: its text is not its last applied op's (${last?.requestId ?? "the seed"})`,
      );
  }
}

function checkProposals(ledger: Ledger, stored: StoredEntry, out: string[]): void {
  const ids = new Set(stored.proposals.map((p) => p.id));
  const told = new Set<string>();
  for (const op of ledger.ops)
    if (op.landing === "proposed") {
      if (!op.proposalId) out.push(`${op.requestId} was proposed without a proposal id`);
      else if (!ids.has(op.proposalId)) out.push(`lost: proposal ${op.proposalId} is not stored`);
      else told.add(op.proposalId);
    }
  const swarm = stored.proposals.filter((p) => {
    try {
      return ledger.agentIds.has((JSON.parse(p.actor) as { id?: string }).id ?? "");
    } catch {
      return false;
    }
  });
  const extra = swarm.filter((p) => !told.has(p.id));
  const uncertain = ledger.ops.filter((o) => o.landing === "uncertain").length;
  if (extra.length > uncertain)
    out.push(`duplicated: ${extra.length} proposals no op was told (${extra[0]?.id})`);
}

/** §6a.9: on each hot paragraph, grants seen in the order the room queued the requests. */
export function checkQueues(ledger: Ledger, out: string[]): { compared: number } {
  const position = new Map(ledger.grants.map((g) => [g.claimId, g.order]));
  let compared = 0;
  for (const [block, arrivals] of ledger.arrivals) {
    const seen = arrivals.filter((id) => position.has(id));
    for (let i = 1; i < seen.length; i++) {
      const a = position.get(seen[i - 1] as string) as number;
      const b = position.get(seen[i] as string) as number;
      compared++;
      if (b < a)
        out.push(`block ${block}: ${seen[i]} was granted before ${seen[i - 1]}, queued earlier`);
    }
  }
  return { compared };
}

export function checkSwarm(ledger: Ledger, stored: StoredEntry, hashOf: HashOf): string[] {
  const out: string[] = [];
  checkAudit(ledger, stored, out);
  checkBlocks(ledger, stored, hashOf, out);
  checkProposals(ledger, stored, out);
  const queues = checkQueues(ledger, out);
  const queued = ledger.events.get("granted_from_queue") ?? 0;
  if (queued > 1 && queues.compared === 0)
    out.push("no queued grant was seen by people: the order cannot be judged");
  const unanswered = ledger.ops.filter((o) => o.landing === "unanswered");
  if (unanswered.length)
    out.push(`${unanswered.length} writes never answered (${unanswered[0]?.requestId})`);
  return out;
}
