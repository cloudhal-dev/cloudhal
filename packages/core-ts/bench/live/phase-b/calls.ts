/**
 * The phase B swarm's agent calls, as the MCP server makes them for `claim_work`, `renew_claim`,
 * `release_claim`, `plan_work`, `get_activity` and `edit_body` on a live article: one room request
 * each, the touch riding along, the reply's `notices[]` acted on (`live-collaboration` skill):
 * `slow_down` waits `retryAfterMs`, `run_stopped` stops, `claim_granted` and `taken_over` are
 * remembered for the agent's next move.
 */
import type { LiveNotice } from "@cloudhal/core-contracts";
import { sha256Hex } from "../../../src/hash.ts";
import type {
  CoordAnswer,
  CoordOp,
  CoordRequest,
  RoomWriteAnswer,
  RoomWriteRequest,
} from "../../../src/live/index.ts";
import type { AgentCtx, Ledger, OpRecord } from "./ledger.ts";
import { postJson, type SwarmTarget } from "./target.ts";

export interface Swarm {
  t: SwarmTarget;
  ledger: Ledger;
  /** The share of writes whose answer is lost and sent again with the same `requestId`. */
  loseAnswers: number;
}

function heed(s: Swarm, ctx: AgentCtx, notices: readonly LiveNotice[] | undefined): void {
  for (const n of notices ?? []) {
    s.ledger.notice(n);
    if (n.code === "slow_down") ctx.pauseUntil = performance.now() + (n.retryAfterMs ?? 1_000);
    else if (n.code === "run_stopped") ctx.stopped = true;
    else if (n.code === "claim_granted" && n.claimId) ctx.granted.add(n.claimId);
    else if (n.code === "taken_over" && n.claimId) ctx.takenOver.add(n.claimId);
  }
}

const requestId = (ctx: AgentCtx, kind: string) =>
  `${kind}_${ctx.actor.id}_${ctx.calls++}_${Math.floor(ctx.rand() * 1e9).toString(36)}`;

/** One room API call (`claim_work`, `renew_claim`, `plan_work`…); undefined when it never answered. */
export async function coord(
  s: Swarm,
  ctx: AgentCtx,
  op: CoordOp & { tool: string },
): Promise<CoordAnswer | undefined> {
  const { tool, ...rest } = op;
  const request = {
    ...rest,
    actor: ctx.actor,
    requestId: requestId(ctx, "co"),
    touch: { call: { tool }, run: ctx.run },
  } as CoordRequest;
  const answer = await postJson<CoordAnswer>(s.t, {
    via: ctx.via,
    path: "/coord",
    payload: { siteId: s.ledger.seed.siteId, entryId: s.ledger.seed.entryId, request },
  });
  s.ledger.agentCalls.push(answer.ms);
  if (answer.status !== 200 || !answer.body) {
    s.ledger.count(`coord_failed_${answer.status}`);
    return undefined;
  }
  heed(s, ctx, answer.body.notices);
  return answer.body;
}

let opCount = 0;

/** A paragraph only this op writes. */
const textOf = (ctx: AgentCtx) =>
  `${ctx.actor.name} wrote this, op ${++opCount} (${Math.floor(ctx.rand() * 1e9).toString(36)}).`;

function writeRequest(
  s: Swarm,
  ctx: AgentCtx,
  op: { block: string; text: string; claimId?: string },
): RoomWriteRequest {
  const { seed } = s.ledger;
  return {
    requestId: requestId(ctx, "rw"),
    actor: ctx.actor,
    writer: {
      actor: { kind: "agent", id: ctx.actor.id, name: ctx.actor.name },
      scopes: ["*"],
      mode: "auto",
    },
    client: "mcp swarm",
    tool: "edit_body",
    args: {
      siteId: seed.siteId,
      entryId: seed.entryId,
      rev: seed.rev,
      ops: [
        {
          op: "replace",
          block: op.block,
          ifHash: s.ledger.hashes.get(op.block),
          markdown: op.text,
        },
      ],
    },
    formsWrite: false,
    ...(op.claimId ? { claimId: op.claimId } : {}),
    touch: { call: { tool: "edit_body", ops: 1 }, run: ctx.run },
    at: s.ledger.at(op.block),
  };
}

/** How a write's answer lands in the ledger. */
async function record(
  s: Swarm,
  rec: OpRecord,
  answer: RoomWriteAnswer | undefined,
  retried: boolean,
) {
  if (!answer) {
    rec.landing = "unanswered";
    return;
  }
  if (answer.status === "applied") {
    rec.landing = "applied";
    rec.seq = answer.seq;
    s.ledger.hashes.set(rec.block, await sha256Hex(rec.text));
    return;
  }
  if (answer.status === "proposed") {
    rec.landing = "proposed";
    const proposal = answer.result.proposal as { id?: string } | undefined;
    if (proposal?.id) rec.proposalId = proposal.id;
    return;
  }
  const seq = answer.error.details?.seq;
  if (answer.error.code === "conflict" && typeof seq === "number") {
    // "this exact call was applied a moment ago": the first send landed, once.
    rec.landing = "applied";
    rec.seq = seq;
    s.ledger.hashes.set(rec.block, await sha256Hex(rec.text));
    return;
  }
  // A retry refused for a stale hash may mean the first send landed before a handoff.
  rec.landing = retried && answer.error.code === "conflict" ? "uncertain" : "refused";
  rec.code = answer.error.code;
  if (rec.landing === "uncertain") s.ledger.hashes.set(rec.block, await sha256Hex(rec.text));
}

/** `edit_body` replacing one block, with its `ifHash`, under `claimId` when given. */
export async function write(
  s: Swarm,
  ctx: AgentCtx,
  op: { block: string; claimId?: string },
): Promise<OpRecord> {
  const text = textOf(ctx);
  const request = writeRequest(s, ctx, { ...op, text });
  const rec: OpRecord = {
    requestId: request.requestId,
    actorId: ctx.actor.id,
    runId: ctx.run.runId,
    block: op.block,
    text,
    landing: "unanswered",
    sentAt: performance.now(),
  };
  s.ledger.ops.push(rec);
  const payload = { siteId: s.ledger.seed.siteId, entryId: s.ledger.seed.entryId, request };
  const post = { via: ctx.via, path: "/write", payload };
  let retried = false;
  if (ctx.rand() < s.loseAnswers) {
    // The answer is lost on the way back (a dropped connection): send the same request again.
    await postJson<RoomWriteAnswer>(s.t, post);
    s.ledger.count("answers_lost");
    retried = true;
  }
  const answer = await postJson<RoomWriteAnswer>(s.t, post);
  s.ledger.agentCalls.push(answer.ms);
  if (answer.status !== 200 && answer.status !== 0) s.ledger.count(`write_http_${answer.status}`);
  // A request that failed in flight and was sent again counts as retried too.
  if (answer.attempts > 1) retried = true;
  await record(s, rec, answer.status === 200 ? answer.body : undefined, retried);
  heed(s, ctx, answer.body?.notices);
  return rec;
}
