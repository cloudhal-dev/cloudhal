/**
 * Derived agent presence (RFC-0058 §3): every MCP tool call that names a node touches that node's
 * room after the policy decision, allowed or refused. Fire-and-forget within `TOUCH_BUDGET_MS`:
 * nothing here throws or holds a call up longer. Reads touch at most once per agent per node
 * every 10 s (`LiveMemory.admit`); writes always touch. With the site's `live` setting `off`, or a
 * runtime without rooms, nothing is sent.
 */
import type { Decision } from "@cloudhal/agent-runtime";
import { isValid, type LiveActivity } from "@cloudhal/core-contracts";
import { liveAtLeast } from "@cloudhal/core-ts";
import { activityOfTool, stepOf } from "@cloudhal/core-ts/live";
import type { ToolContext, ToolDefinition } from "./common.ts";
import { isolateMemory, type LiveTouch, liveLevel, TOUCH_BUDGET_MS, withinBudget } from "./live.ts";
import { liveActor, liveRunOf } from "./live-actor.ts";
import { locatorOf, nodeLocator } from "./live-locator.ts";

/** One finished call, as the touch needs it. */
export interface CallReport {
  def: ToolDefinition;
  args: Record<string, unknown>;
  /** `mcp <client name>`, or `schedule` inside an automation run (`clientOf`). */
  client: string;
  /** The decision `runTool` reached; absent when the call threw. */
  decision?: Decision["kind"] | undefined;
  result?: unknown;
  /** B4b: the reply can carry `notices[]` (`wantsNotices`); the touch asks the room for them. */
  notices?: boolean;
}

const EPOCH = "1970-01-01T00:00:00.000Z";

/** The activity when it is not the one the tool's name implies: a call waiting for a person. */
function activityOf(call: CallReport): LiveActivity | undefined {
  if (call.decision === "approval-required") return "waiting_approval";
  if (call.def.classify?.(call.args) === "propose") return "waiting_approval";
  const status = (call.result as { status?: unknown } | undefined)?.status;
  return status === "approval-pending" ? "waiting_approval" : undefined;
}

/** True when the touch would make a presence entry of the contract (what the room checks too). */
function fits(touch: LiveTouch): boolean {
  const step = stepOf(touch.call);
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "presenceDelta",
    seq: 0,
    upsert: [
      {
        actor: touch.actor,
        at: touch.at,
        activity: touch.call.activity ?? activityOfTool(touch.call.tool),
        since: EPOCH,
        ...(step !== undefined ? { step } : {}),
      },
    ],
    remove: [],
  });
}

/** The touch a call makes, or nothing when it names no node or its caller is not an agent. */
export function touchOf(ctx: ToolContext, call: CallReport): LiveTouch | undefined {
  const siteId =
    typeof call.args.siteId === "string" ? call.args.siteId : ctx.run?.automation.siteId;
  if (!siteId) return undefined;
  const at = locatorOf(call.def.name, call.args, siteId, call.result);
  if (!at) return undefined;
  const actor = liveActor(ctx.principal, {
    run: ctx.run,
    session: ctx.session,
    client: call.client,
  });
  if (!actor) return undefined;
  const activity = activityOf(call);
  const ops = Array.isArray(call.args.ops) ? call.args.ops.length : undefined;
  const run = liveRunOf(ctx.run, ctx.session);
  const touch: LiveTouch = {
    actor,
    at,
    call: {
      tool: call.def.name,
      ...(ops !== undefined ? { ops } : {}),
      ...(activity ? { activity } : {}),
    },
    ...(run ? { run } : {}),
  };
  if (fits(touch)) return touch;
  const coarse = { ...touch, at: nodeLocator(at) };
  return fits(coarse) ? coarse : undefined;
}

/**
 * Touches the call's node, within the budget. True when a room took a touch; false when nothing
 * was sent (no node, not an agent, live off, a read coalesced) or the room did not answer in time.
 * Notices the room handed over (B4b, `CallReport.notices`) go to `ctx.liveCall.notices`.
 */
export async function touchAfterCall(ctx: ToolContext, call: CallReport): Promise<boolean> {
  const live = ctx.live;
  if (!live) return false;
  // A room-sequenced write showed in presence in its own request (§6a.8).
  if (ctx.liveCall?.roomTouched) return true;
  const touch = touchOf(ctx, call);
  if (!touch) return false;
  const write = call.def.annotations.readOnlyHint !== true;
  const memory = live.memory ?? isolateMemory;
  const key = `${touch.at.siteId}\n${touch.actor.id}\n${touch.at.node.kind}:${touch.at.node.id}\n${touch.actor.runId ?? ""}`;
  return withinBudget(
    async () => {
      if (!liveAtLeast(await liveLevel(ctx, touch.at.siteId), "presence")) return false;
      if (!memory.admit(key, write)) return false;
      const answer = await live.touch(call.notices ? { ...touch, notices: true } : touch);
      if (typeof answer === "boolean") return answer;
      if (ctx.liveCall && answer.notices.length > 0)
        ctx.liveCall.notices = [...(ctx.liveCall.notices ?? []), ...answer.notices];
      return true;
    },
    false,
    TOUCH_BUDGET_MS,
  );
}
