/**
 * The tools a live room runs for its ops (RFC-0058 §6a.3): the same definitions the MCP server
 * lists, so an op inside a room is checked and planned by the code that runs it outside one.
 */
import type { RoomWriteTool } from "@cloudhal/core-ts/live";
import { bodyTools } from "./body-tools.ts";
import type { ToolDefinition } from "./common.ts";
import { entryTools } from "./entry-tools.ts";
import { surfaceTools } from "./surface-tools.ts";

let known: Map<string, ToolDefinition> | undefined;

/** The definition of a room-sequenced tool. */
export function roomTool(name: RoomWriteTool): ToolDefinition {
  known ??= new Map(
    [...bodyTools(), ...surfaceTools(), ...entryTools()].map((t) => [t.name, t] as const),
  );
  const tool = known.get(name);
  if (!tool) throw new Error(`live room: no tool ${name}`);
  return tool;
}
