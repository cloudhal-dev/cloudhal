/**
 * RFC-0058 §6a.3's room-sequenced writes as data: what the MCP server sends a node's room for one
 * write call, what the room answers, and what it keeps in its op log. One request per call (a
 * `fetch()` to the Durable Object, a method call on Node); the call's touch rides along (§6a.8).
 *
 * The actor, the writer's scopes and mode, and whether it may change a Form come from the server
 * that authorized the call, never from the caller's arguments. A `requestId` makes a retried
 * request answer what the first one did (§9).
 */
import type { Actor, LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import type { LiveRole } from "./claim-rules.ts";
import type { CoordTouch } from "./coordination-types.ts";
import type { LiveNotice } from "./notices.ts";
import type { LiveRun } from "./runs.ts";

/** The tools whose writes a live room sequences (§6a.3). */
export const ROOM_WRITE_TOOLS = ["edit_body", "patch_draft", "update_entry"] as const;
export type RoomWriteTool = (typeof ROOM_WRITE_TOOLS)[number];

export const isRoomWriteTool = (tool: unknown): tool is RoomWriteTool =>
  typeof tool === "string" && (ROOM_WRITE_TOOLS as readonly string[]).includes(tool);

/**
 * A person's `fieldSet` (§4, phase C4a) as the op log keeps it: `args` is `{field, value}`. It
 * enters the same log as agents' calls, so a checkpoint writes it in the same CAS and a room
 * rebuilt from its log applies it again, once.
 */
export const FIELD_SET_OP = "field_set";

/**
 * A person's page `patch` (§4, phase C4b) as the op log keeps it: `args` is `{ops, clientId?,
 * batchId?, rest?}`, the ops as the room committed them (after rebase and repairs), so applying the
 * log again needs no rebase; `rest` marks a whole-page REST save the room turned into a patch.
 */
export const PAGE_PATCH_OP = "page_patch";

/**
 * A batch of body steps (§4, phase D3) as the op log keeps it: `args` is `{steps, clientId,
 * batchId}` (`steps`: the batch as the room committed it, after rebase, never empty) and, for the
 * room's own naming steps after a checkpoint, `carry: true`. The log keeps them in commit order, so
 * a room rebuilt from its storage commits them again on the body it checkpointed.
 */
export const BODY_STEPS_OP = "body_steps";

/** What one logged op ran: a room-sequenced tool, a person's field set, page patch or body steps. */
export type LoggedTool =
  | RoomWriteTool
  | typeof FIELD_SET_OP
  | typeof PAGE_PATCH_OP
  | typeof BODY_STEPS_OP;

/** Who writes, as the policy engine decided the call: the room runs the per-op checks as it. */
export interface RoomWriter {
  actor: Actor;
  scopes: string[];
  mode?: string;
}

export interface RoomWriteRequest {
  requestId: string;
  /** The actor as presence and claims see it (`coordActor`). */
  actor: LiveActor;
  /** A person's role on the site (agents have none, §6). */
  role?: LiveRole;
  writer: RoomWriter;
  /** `mcp <client name>` (`clientOf`). */
  client: string;
  tool: RoomWriteTool;
  /** The tool's arguments, as the call passed them (without `runId` and `claimId`). */
  args: Record<string, unknown>;
  /** The writer holds `forms:write` (RFC-0053 §6); without it the room checks through `withoutFormWrites`. */
  formsWrite: boolean;
  /** The claim the call says it works under (§7). */
  claimId?: string;
  /** The call's touch (§3): shown in presence in the same request, unless its run was stopped. */
  touch?: CoordTouch;
  /**
   * Where the call is on the node (`locatorOf`, as precise as its arguments allow): presence
   * shows it there, and the exclusive claims of others covering it refuse the call (§6).
   */
  at: LiveLocator;
  /**
   * The site's `live.maxAgents` as the server read it (B4b, §6a.7): the agent identities one
   * principal may run on the node at once. Absent: the default (50).
   */
  maxAgents?: number;
}

/** A refusal: the tool error the MCP server throws (`code: message`). */
export interface RoomWriteError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type RoomWriteAnswer =
  | {
      status: "applied";
      /** The op's place in the room's log (`audit.seq`). */
      seq: number;
      /** True while the op waits for a checkpoint: `rev` in `result` is the last committed one. */
      pending: boolean;
      /** The tool's reply, as the tool builds it. */
      result: Record<string, unknown>;
      notices: LiveNotice[];
    }
  | {
      /**
       * B4b (§6): a person was in the way, so the write became a proposal or joined its run's
       * branch; nothing changed on the node. `result` is the tool's propose reply (`proposal`).
       */
      status: "proposed";
      result: Record<string, unknown>;
      notices: LiveNotice[];
    }
  | { status: "refused"; error: RoomWriteError; notices: LiveNotice[] };

/** One op of the room's log: the call as it was applied, enough to apply it again. */
export interface LoggedOp {
  seq: number;
  /** When it was applied (ms). */
  at: number;
  requestId: string;
  /** SHA-256 of the actor and the canonical call: a repeated call is a duplicate (§6a.3). */
  digest: string;
  actor: LiveActor;
  writer: RoomWriter;
  client: string;
  run?: LiveRun;
  tool: LoggedTool;
  args: Record<string, unknown>;
  formsWrite: boolean;
  /**
   * An agent's `edit_body` on a body people edit live (§4 "Agents", phase D4): the batch of steps
   * the room committed for it (`steps` never empty), so the log applies it again as a person's
   * batch (`BODY_STEPS_OP`'s `args`), never by running the tool again.
   */
  body?: { steps: unknown[]; clientId: string; batchId: string };
}

/** What a room keeps of its op log between flushes (`OpLog.meta`). */
export interface OpLogMeta {
  v: 1;
  /** The last sequence number handed out. */
  seq: number;
  /** Ops up to this one are in the store. */
  checkpointed: number;
  /** The `rev` the last checkpoint wrote (or the room loaded). */
  rev: number;
  /** A checkpoint in flight: ops up to `through` were being written (§9: did it land?). */
  inflight?: { through: number };
  /** The segment's snapshot (§4), carried in replies. */
  snapshotId?: string;
  /** Seeds the ids the log's ops mint (`seededIds`), so applying them again mints the same ids. */
  salt?: string;
  /**
   * The `rev` the room loaded the node at: a call's `rev` from here to the current one is the
   * room's own (only room ops came between), so it is taken as current; an older one is stale.
   */
  base?: number;
  /**
   * A live body's refused checkpoints (§4, phase D3b): when the refusals began (ms), and the last
   * op a refused recovery revision held (`tried`), so a room rebuilt from its storage keeps its
   * hour and does not try the same recovery again.
   */
  recovery?: { since: number; tried?: number };
}
