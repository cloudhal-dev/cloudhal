/**
 * What an agent's presence says it is doing (RFC-0058 §3): the activity follows from the tool,
 * and `step` is built from the tool's name and op count by the server, never from agent prose.
 */
import type { LiveActivity } from "@cloudhal/core-contracts";

/** One MCP tool call as the room hears of it. */
export interface ToolCall {
  /** The tool's name, as registered (`edit_body`, `get_page`). */
  tool: string;
  /** How many ops the call carries, for writes that take arrays. */
  ops?: number;
  /** Overrides the activity the tool's name implies (an approval wait, say). */
  activity?: LiveActivity;
}

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const EDITING = new Set(["edit_body", "patch_draft", "import_surface", "repair_blocks"]);

/** True for names that may appear in a `step`: registered tool names only. */
export const isToolName = (tool: string): boolean => TOOL_NAME.test(tool);

/** The activity a tool's name implies: reads view, writes edit, proposals wait for a person. */
export function activityOfTool(tool: string): LiveActivity {
  if (tool.startsWith("propose_") || tool === "request_elevation") return "waiting_approval";
  if (EDITING.has(tool)) return "editing";
  if (/^(update|create|delete|set|save|rename|remove)_/.test(tool)) return "editing";
  return "viewing";
}

/** The `step` text, such as "edit_body · 3 ops", or nothing for a name that is not a tool's. */
export function stepOf(call: ToolCall): string | undefined {
  if (!isToolName(call.tool)) return undefined;
  const ops = call.ops;
  if (ops === undefined || !Number.isSafeInteger(ops) || ops < 1) return call.tool;
  return `${call.tool} · ${ops} ${ops === 1 ? "op" : "ops"}`;
}
