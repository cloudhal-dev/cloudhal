/**
 * RFC-0058 §6, §7 (phase B4b): every MCP reply on a live node carries the agent's waiting notices
 * in `structuredContent.notices[]` (`preempted`, `claim_granted`, `claim_expired`, `run_stopped`,
 * `taken_over`, `slow_down`, `downgraded_to_proposal`, `save_refused`), not only the claim tools'.
 *
 * - The room-sequenced writes get them in the room's answer (`live-writes.ts`).
 * - Every other node tool asks for them with the call's touch (`LiveTouch.notices`): the room hands
 *   the mailbox over with its answer, and `handleToolCall` adds them to the reply (or, for an
 *   error, to its text). A read whose touch is coalesced (§3: once per agent per node every 10 s)
 *   gets them with the next touch; they wait in the room's mailbox for 15 minutes.
 * - Their output schemas gain an optional `notices` (additive). It is kept compact (`code` and
 *   the notice's fields, as `LiveNotice` in the live-frame contract defines them), so the tool list
 *   does not carry the contract's definitions once per tool.
 */
import type { LiveNotice } from "@cloudhal/core-contracts";
import type { JsonSchema, ToolDefinition } from "./common.ts";

/** Arguments that make a tool a node tool (it reads or writes one entry, page, term or menu). */
const NODE_ARGS = ["entryId", "pageId", "termId", "menuId"];

/** True for a tool whose arguments name one node. */
export const isNodeTool = (own: Record<string, unknown>): boolean =>
  NODE_ARGS.some((key) => Object.hasOwn(own, key));

/** At most this many notices in one reply (the contract's `LiveNotices` cap). */
export const REPLY_NOTICES_MAX = 50;

/** The compact `notices` property of a node tool's output. */
export const NOTICES_OUTPUT: JsonSchema = {
  type: "array",
  maxItems: REPLY_NOTICES_MAX,
  description:
    "RFC-0058: what changed around you on this live node, by code (preempted, claim_granted, claim_expired, run_stopped, taken_over, slow_down, downgraded_to_proposal, save_refused); act on it before your next write",
  items: {
    type: "object",
    required: ["code"],
    properties: { code: { type: "string", pattern: "^[a-z][a-z_]{0,63}$" } },
  },
};

const isObjectSchema = (schema: JsonSchema): boolean =>
  schema.type === "object" && typeof schema.properties === "object" && schema.properties !== null;

/** True when a tool's reply can carry notices: a node tool with an object reply of its own. */
export function wantsNotices(def: ToolDefinition): boolean {
  const own = (def.inputSchema.properties ?? {}) as Record<string, unknown>;
  return isNodeTool(own) && !def.renderContent && isObjectSchema(def.outputSchema);
}

/** A node tool's output schema with `notices` (unchanged when it has them, or cannot). */
export function withNoticesOutput(def: ToolDefinition): ToolDefinition {
  if (!wantsNotices(def)) return def;
  const props = def.outputSchema.properties as Record<string, unknown>;
  if (Object.hasOwn(props, "notices")) return def;
  return {
    ...def,
    outputSchema: { ...def.outputSchema, properties: { ...props, notices: NOTICES_OUTPUT } },
  };
}

/** A reply with `notices` added (a plain object reply only; anything else is left alone). */
export function withReplyNotices(result: unknown, notices: readonly LiveNotice[]): unknown {
  if (notices.length === 0 || typeof result !== "object" || result === null) return result;
  if (Array.isArray(result)) return result;
  const had = (result as { notices?: unknown }).notices;
  const before = Array.isArray(had) ? (had as LiveNotice[]) : [];
  return { ...result, notices: [...before, ...notices].slice(0, REPLY_NOTICES_MAX) };
}

/** An error's text with the notices that came with the call (they would be lost otherwise). */
export function errorTextWithNotices(text: string, notices: readonly LiveNotice[] | undefined) {
  return notices?.length ? `${text}\nnotices: ${JSON.stringify(notices)}` : text;
}
