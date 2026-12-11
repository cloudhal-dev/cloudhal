/**
 * What RFC-0058 phase D's gate (`scenario.ts`) needs of a runtime: people's Studio tabs on an
 * article's room at `bodies`, the agent's MCP tool calls, the store afterwards, and the runtime's
 * clock. The Node run (`packages/api/test/live-gate-d.test.ts`) implements it over
 * `MemoryLiveRooms`, an MCP client paired with the API in process and fake timers (`wait` moves
 * the clock); the workerd run (`packages/cloudflare/test/live-gate-d-workerd.test.ts`) over the real
 * `WorkspaceRoom` and `/mcp` on wrangler's harness, where `wait` sleeps.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";

/** A room frame as the gate reads it (the contract's frames, loosely). */
export type GateFrame = { kind: string } & Record<string, unknown>;

/** A person's tab joined to the article's room. */
export interface PersonLink {
  /** Sends a client frame (`schemaVersion` is added). */
  send(frame: { kind: string } & Record<string, unknown>): void;
  close(): void;
}

/** One MCP tool call's outcome, as the client saw it. */
export interface CallResult {
  error: boolean;
  /** The tool error's code (`conflict`, `invalid`, …) when `error`. */
  code?: string;
  text: string;
  data: Record<string, unknown>;
}

/** What the store holds for the article. */
export interface StoredBody {
  entry: ContentEntry;
  /** The audit rows that carry a room `seq`, in order. */
  audit: { seq: number; actor_id: string; tool: string }[];
  /** The body proposals filed on the article (`actor` as stored: JSON). */
  proposals: { id: string; actor: string }[];
}

export interface BodyGateTarget {
  /** The agent's actor id (the MCP principal's). */
  readonly agentId: string;
  /**
   * A site at `bodies` with one article whose body is `markdown`, its author someone who never
   * joins (so no agent write is held back for a present owner). Call once, first.
   */
  seed(markdown: string): Promise<ContentEntry>;
  /** Joins `actor` with edit access at `bodies`; every frame the room sends goes to `onFrame`. */
  join(actor: LiveActor, onFrame: (frame: GateFrame) => void): Promise<PersonLink>;
  /** One tool call as the agent, through the MCP server. */
  call(tool: string, args: Record<string, unknown>): Promise<CallResult>;
  stored(): Promise<StoredBody>;
  /** Lets `ms` pass on the runtime's clock (a fake clock moves; a real one is slept on). */
  wait(ms: number): Promise<void>;
  /** The runtime's clock (ms): fake on Node, real on workerd. */
  now(): number;
}

/** A tool error's code: MCP error texts read `<code>: <message>`. */
export function toolErrorCode(text: string): string {
  const colon = text.indexOf(":");
  const word = colon > 0 && colon <= 40 ? text.slice(0, colon) : "";
  return /^[a-z_]+$/.test(word) ? word : "unknown";
}

const person = (id: string, name: string, color: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color,
  client: "studio",
});

/** The gate's typists, its observer (a tab that never types) and a late tab. */
export const GATE_PEOPLE = [
  person("user_gated00001", "Ada", "#2f6fdb"),
  person("user_gated00002", "Bob", "#d9480f"),
  person("user_gated00003", "Cyd", "#2b8a3e"),
] as const;
export const GATE_OBSERVER = person("user_gated00009", "Obs", "#6b7280");
export const GATE_LATE = person("user_gated00010", "Lee", "#8a3ffc");
/** The article's author: never joins. */
export const GATE_AUTHOR = { kind: "human" as const, id: "user_gatedauth01", name: "Dee" };
