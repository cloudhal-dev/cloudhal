/**
 * What RFC-0058 phase C's gate (`scenario.ts`) needs of a runtime: people's Studio connections to
 * the page's room, an agent's MCP tool calls, and what the store holds afterwards. The Node run
 * (`packages/api/test/live-gate-c.test.ts`) implements it over `MemoryLiveRooms` and an MCP client
 * paired with the server in process; the workerd run (`packages/cloudflare/test/
 * live-gate-c-workerd.test.ts`) over the real `WorkspaceRoom` and `/mcp` on wrangler's harness.
 */
import type { LiveActor, Page } from "@cloudhal/core-contracts";

/** A room frame as the gate reads it (the contract's frames, loosely). */
export type GateFrame = { kind: string } & Record<string, unknown>;

/** A person's tab joined to the page's room. */
export interface PersonLink {
  /** Sends a client frame (`schemaVersion` is added). */
  send(frame: { kind: string } & Record<string, unknown>): void;
  close(): void;
}

/** One MCP tool call's outcome, as the client saw it. */
export interface CallResult {
  error: boolean;
  /** The tool error's code (`conflict`, `invalid_surface`, …) when `error`. */
  code?: string;
  text: string;
  data: Record<string, unknown>;
}

/** What the store holds for the page after the run. */
export interface StoredState {
  page: Page;
  /** The audit rows that carry a room `seq`, in order. */
  audit: { seq: number; actor_id: string; tool: string }[];
  /** The page proposals filed on the page. */
  proposals: { id: string; actorId: string; patches: number }[];
}

export interface GateTarget {
  /** The page as seeded (the site at `coordination`). */
  readonly page: Page;
  /** The agent's actor id (the MCP principal's). */
  readonly agentId: string;
  /** Joins `actor` with edit access at `coordination`; every frame the room sends goes to `onFrame`. */
  join(actor: LiveActor, onFrame: (frame: GateFrame) => void): Promise<PersonLink>;
  /** One tool call as the agent, through the MCP server. */
  call(tool: string, args: Record<string, unknown>): Promise<CallResult>;
  stored(): Promise<StoredState>;
}

/** A tool error's code: MCP error texts read `<code>: <message>`. */
export function toolErrorCode(text: string): string {
  const colon = text.indexOf(":");
  const word = colon > 0 && colon <= 40 ? text.slice(0, colon) : "";
  return /^[a-z_]+$/.test(word) ? word : "unknown";
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** p50, p95 and max of `samples` (ms, one decimal). */
export function quantiles(samples: number[]): { n: number; p50: number; p95: number; max: number } {
  const s = [...samples].sort((x, y) => x - y);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? Number.NaN;
  const round = (v: number) => Math.round(v * 10) / 10;
  return { n: s.length, p50: round(q(0.5)), p95: round(q(0.95)), max: round(s.at(-1) ?? 0) };
}
