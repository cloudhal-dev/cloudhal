/**
 * The phase B swarm's agents (RFC-0058 §6a.9), each in its own session run:
 * - **direct writers** own a paragraph each and rewrite it with `edit_body` and `ifHash`;
 * - **queuers** take turns on a few hot paragraphs: `claim_work {wait: true}` (exclusive), poll
 *   `renew_claim` until `claim_granted`, write under the claim, release; some vanish while queued;
 * - **orchestrators** post a plan (`plan_work`), watch the board (`get_activity`) and put back
 *   items whose claim expired; their **sub-agents** open child runs (`parentRunId`), take items
 *   (`claim_work {workItemId}`), write and release; a few vanish holding an item, and one item is
 *   taken over by a person (they yield on `taken_over`).
 */
import type { LiveWorkItem } from "@cloudhal/core-contracts";
import { coord, type Swarm, write } from "./calls.ts";
import { type AgentCtx, agentActor, runFor } from "./ledger.ts";
import { postJson, seeded, sleep } from "./target.ts";

export interface Agents {
  s: Swarm;
  until: number;
  /** Mean gap between one agent's calls (ms). */
  callEveryMs: number;
  principals: number;
}

const QUEUE_TTL_SEC = 6;
const ITEM_TTL_SEC = 8;
const POLL_MS = 300;

/** An agent with its session run opened on the article's room (`open_run`). */
export async function openAgent(
  a: Agents,
  n: number,
  run: { label: string; parentRunId?: string },
): Promise<AgentCtx> {
  const r = runFor(n, run.label, run.parentRunId);
  const actor = agentActor(n, r, a.principals);
  a.s.ledger.agent(actor, r);
  const up = a.s.t.up();
  const via = up[n % up.length] ?? 0;
  const { siteId, entryId } = a.s.ledger.seed;
  await postJson(a.s.t, { via, path: "/run", payload: { siteId, entryId, request: r } });
  return {
    n,
    actor,
    run: r,
    via,
    rand: seeded(1_000 + n),
    granted: new Set(),
    takenOver: new Set(),
    pauseUntil: 0,
    stopped: false,
    calls: 0,
  };
}

/** Waits about one call gap (jittered), and any `slow_down` the room asked for. */
async function pace(a: Agents, ctx: AgentCtx): Promise<void> {
  const gap = a.callEveryMs * (0.5 + ctx.rand());
  await sleep(Math.max(gap, ctx.pauseUntil - performance.now()));
}

const live = (a: Agents, ctx: AgentCtx) => performance.now() < a.until && !ctx.stopped;

export async function directWriter(a: Agents, ctx: AgentCtx, block: string): Promise<void> {
  await sleep(ctx.rand() * a.callEveryMs);
  while (live(a, ctx)) {
    await write(a.s, ctx, { block });
    await pace(a, ctx);
  }
}

/** Claims on a hot paragraph go out one at a time, so the order the room queued them is known. */
const queueLocks = new Map<string, Promise<unknown>>();

function inOrder<T>(block: string, run: () => Promise<T>): Promise<T> {
  const before = queueLocks.get(block) ?? Promise.resolve();
  const next = before.then(run, run);
  queueLocks.set(
    block,
    next.catch(() => undefined),
  );
  return next;
}

/** Polls `renew_claim` on a queued claim until it is granted (or the agent gives up). */
async function waitForGrant(a: Agents, ctx: AgentCtx, claimId: string): Promise<boolean> {
  const giveUp = a.until + 20_000;
  while (performance.now() < giveUp && !ctx.stopped) {
    if (ctx.granted.has(claimId)) return true;
    await sleep(POLL_MS);
    const answer = await coord(a.s, ctx, { tool: "renew_claim", op: "renew", claimId });
    if (answer?.status === "renewed") return true;
    if (answer && answer.status !== "waiting" && !ctx.granted.has(claimId)) return false;
  }
  return false;
}

export async function queuer(
  a: Agents,
  ctx: AgentCtx,
  block: string,
  vanish: number,
): Promise<void> {
  await sleep(ctx.rand() * a.callEveryMs);
  while (live(a, ctx)) {
    const scope = [a.s.ledger.at(block)];
    const answer = await inOrder(block, async () => {
      const got = await coord(a.s, ctx, {
        tool: "claim_work",
        op: "claim",
        scope,
        intent: "Swarm: rewrite a hot paragraph",
        mode: "exclusive",
        ttlSec: QUEUE_TTL_SEC,
        wait: true,
      });
      if (got?.status === "granted") a.s.ledger.queued(block, got.claim.id);
      if (got?.status === "queued") a.s.ledger.queued(block, got.claimId);
      return got;
    });
    if (answer?.status === "queued" && ctx.rand() < vanish) {
      // Disconnected while waiting: no renewals; the room lets the request lapse.
      a.s.ledger.count("queuers_vanished");
      await sleep((QUEUE_TTL_SEC + 2) * 1_000);
      continue;
    }
    const claimId =
      answer?.status === "granted"
        ? answer.claim.id
        : answer?.status === "queued"
          ? answer.claimId
          : undefined;
    if (!claimId) {
      a.s.ledger.count(`queue_${answer?.status ?? "unanswered"}`);
      await pace(a, ctx);
      continue;
    }
    if (answer?.status === "queued") {
      a.s.ledger.count("queued");
      if (!(await waitForGrant(a, ctx, claimId))) {
        await coord(a.s, ctx, { tool: "release_claim", op: "release", claimId });
        continue;
      }
      a.s.ledger.count("granted_from_queue");
    }
    await write(a.s, ctx, { block, claimId });
    await coord(a.s, ctx, { tool: "release_claim", op: "release", claimId });
    await pace(a, ctx);
  }
}

/** One orchestrator's plan: the items its sub-agents take, put back when a claim expires. */
export interface Plan {
  orchestrator: AgentCtx;
  pool: { id: string; block: string }[];
  items: LiveWorkItem[];
  /** Item ids a sub-agent holds now. */
  held: Set<string>;
}

export async function orchestrate(a: Agents, ctx: AgentCtx, blocks: string[]): Promise<Plan> {
  const answer = await coord(a.s, ctx, {
    tool: "plan_work",
    op: "plan",
    items: blocks.map((block, k) => ({
      scope: [a.s.ledger.at(block)],
      intent: `Swarm plan ${ctx.n}: rewrite paragraph ${k + 1}`,
    })),
  });
  const items = answer?.status === "planned" ? answer.items : [];
  if (items.length !== blocks.length) a.s.ledger.count("plan_failed");
  const pool = items.map((item) => ({ id: item.id, block: item.scope[0]?.block ?? "" }));
  return { orchestrator: ctx, pool, items, held: new Set() };
}

/** The orchestrator watches its board and puts back items whose claim lapsed. */
export async function watchBoard(a: Agents, plan: Plan): Promise<void> {
  const ctx = plan.orchestrator;
  const mine = new Set(plan.items.map((i) => i.id));
  while (performance.now() < a.until + 15_000 && !ctx.stopped) {
    await sleep(2_000);
    const view = await coord(a.s, ctx, { tool: "get_activity", op: "view" });
    if (view?.status !== "view") continue;
    plan.items = view.workItems.filter((i) => mine.has(i.id));
    const pooled = new Set(plan.pool.map((p) => p.id));
    for (const item of plan.items)
      if (item.state === "planned" && !pooled.has(item.id) && !plan.held.has(item.id)) {
        plan.pool.push({ id: item.id, block: item.scope[0]?.block ?? "" });
        a.s.ledger.count("items_put_back");
      }
    if (plan.items.every((i) => i.state === "done") && performance.now() > a.until) return;
  }
}

/** A sub-agent: takes items until the plan is done; `vanish` once means it disconnects holding one. */
export async function subAgent(
  a: Agents,
  ctx: AgentCtx,
  plan: Plan,
  vanish: boolean,
): Promise<void> {
  await sleep(ctx.rand() * 500);
  while (performance.now() < a.until + 10_000 && !ctx.stopped) {
    const item = plan.pool.shift();
    if (!item) {
      if (plan.items.length > 0 && plan.items.every((i) => i.state === "done")) return;
      await sleep(500);
      continue;
    }
    plan.held.add(item.id);
    const taken = await coord(a.s, ctx, {
      tool: "claim_work",
      op: "take",
      workItemId: item.id,
      mode: "exclusive",
      ttlSec: ITEM_TTL_SEC,
    });
    if (taken?.status !== "granted") {
      plan.held.delete(item.id);
      a.s.ledger.count(`take_${taken?.status ?? "unanswered"}`);
      continue;
    }
    const claimId = taken.claim.id;
    if (vanish) {
      // Gone while holding the item: its claim lapses and the orchestrator puts it back.
      a.s.ledger.count("subagents_vanished");
      plan.held.delete(item.id);
      return;
    }
    await sleep(800 + ctx.rand() * 700); // composing the paragraph
    if (ctx.takenOver.has(claimId)) {
      a.s.ledger.count("yielded_taken_over");
      plan.held.delete(item.id);
      continue;
    }
    await write(a.s, ctx, { block: item.block, claimId });
    if (ctx.takenOver.has(claimId)) a.s.ledger.count("yielded_taken_over");
    else await coord(a.s, ctx, { tool: "release_claim", op: "release", claimId });
    plan.held.delete(item.id);
    await pace(a, ctx);
  }
}
