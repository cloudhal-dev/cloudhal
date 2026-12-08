/**
 * RFC-0058 §6a.1: an agent's listen stream, without the protocol. `openListen` authorizes every
 * target like a call (`authorizeTarget`), opens one room listener per target (`LiveRooms.listen`)
 * and returns a session that hands the transport each target's frames. The server keeps nothing
 * else: the session lives as long as the stream.
 *
 * - **Authorization**, per target and again on every new stream: an agent principal (people use
 *   Studio's `/live`), the site in its reach (`forSite`), an automation key only inside its open
 *   run, `content:read` as `get_activity` asks it (the policy engine), the node on that site
 *   (tenant isolation), and the site's `live` level at `presence` or above. Each decision is an
 *   audit row (`subscriptions/listen`, channel `mcp`).
 * - **Lifetime.** A stream ends after `LISTEN_TTL_MS` (15 minutes, Studio's rejoin) and the client
 *   listens again, so revoked access ends a stream within that window. It also ends when a room
 *   ends its listener (`end`), and when the transport closes.
 * - **Presence.** A listening agent stays present while its stream is open: the session touches
 *   each node at the start and every `LISTEN_TOUCH_MS` (`viewing`, step `listen`).
 * - **Capacity.** A room past `ROOM_LISTENER_CAP` listeners answers `full`; the listen is then
 *   refused with the SDK's capacity error code (`listen_full`).
 */
import {
  type AuditEntry,
  forSite,
  type PolicyEngine,
  type Principal,
} from "@cloudhal/agent-runtime";
import type { LiveActor, LiveFrame } from "@cloudhal/core-contracts";
import { LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import {
  LISTEN_TOUCH_MS,
  LISTEN_TTL_MS,
  type LiveRun,
  ROOM_LISTENER_CAP,
} from "@cloudhal/core-ts/live";
import type { ActivityTarget } from "./listen-uri.ts";
import { isolateMemory, type LiveRooms, TOUCH_BUDGET_MS, withinBudget } from "./live.ts";
import { clientOf, liveActor, liveRunOf } from "./live-actor.ts";
import { type RunContext, resolveRun } from "./schedules.ts";
import type { CloudhalMcpOptions } from "./server.ts";

/** Targets one listen may name (each is one room listener). */
export const LISTEN_TARGETS_MAX = 8;
/** How long opening a room listener may take. */
const OPEN_BUDGET_MS = 3_000;

/** JSON-RPC error codes a refused listen answers with. */
export const LISTEN_ERRORS = {
  /** Malformed or unknown resource URIs (`Invalid params`). */
  invalid: -32602,
  /** Not allowed: not an agent, the site or node out of reach, policy, live off. */
  denied: -32003,
  /** The SDK's own capacity code: a room is full, or rooms did not answer. */
  capacity: -32603,
} as const;

export interface ListenRefusal {
  code: number;
  message: string;
  data: { reason: string; uri?: string; limit?: number };
}

export interface ListenSession {
  /** The agent the stream shows as. */
  readonly actor: LiveActor;
  /** Ends the stream's room listeners and timers (idempotent). */
  close(): void;
}

export interface ListenInput {
  options: Pick<CloudhalMcpOptions, "store" | "live" | "audit" | "schedules" | "now">;
  policy: PolicyEngine;
  principal: Principal;
  targets: ActivityTarget[];
  /** The MCP client's name (`clientInfo.name`), shown as the agent's channel. */
  clientName?: string | undefined;
  /** One target's frames, batched by the room. */
  onFrames(uri: string, frames: LiveFrame[]): void;
  /** The stream is over (`rejoin` after the TTL, or a room's reason); called once. */
  onEnd(reason: string): void;
}

const refuse = (code: number, reason: string, message: string, uri?: string): ListenRefusal => ({
  code,
  message,
  data: { reason, ...(uri ? { uri } : {}) },
});

const agentsOnly = (): ListenRefusal =>
  refuse(
    LISTEN_ERRORS.denied,
    "agents_only",
    "subscriptions/listen is for agents; people follow a document in Studio",
  );

/** True when the node is on the site (the store's own ids decide; tenant isolation). */
async function nodeOnSite(
  options: ListenInput["options"],
  target: ActivityTarget,
): Promise<boolean> {
  const { store } = options;
  const node =
    target.node.kind === "entry"
      ? await store.getContentEntry(target.node.id)
      : await store.getPage(target.node.id);
  return node !== undefined && node !== null && node.siteId === target.siteId;
}

interface Authorized {
  principal: Principal;
  run?: RunContext | undefined;
}

/** One target's decision, like a `get_activity` call on it. */
async function authorizeTarget(
  input: ListenInput,
  target: ActivityTarget,
): Promise<Authorized | ListenRefusal> {
  const { options, policy } = input;
  const { uri, siteId } = target;
  const sited = forSite(input.principal, siteId);
  if (!sited) return refuse(LISTEN_ERRORS.denied, "not_found", `site ${siteId} not found`, uri);
  const resolved = await resolveRun(options.schedules, sited, options.now?.() ?? new Date());
  if (resolved.kind === "outside")
    return refuse(LISTEN_ERRORS.denied, "outside_run", `outside_run: ${resolved.message}`, uri);
  const principal = resolved.kind === "run" ? resolved.principal : sited;
  const run = resolved.kind === "run" ? resolved.run : undefined;
  const args = { siteId, node: { ...target.node } };
  const decision = policy.evaluate(principal, "get_activity", { confirmed: false, args });
  if (decision.kind === "deny")
    return refuse(LISTEN_ERRORS.denied, "denied", `denied: ${decision.reason}`, uri);
  if (!(await nodeOnSite(options, target)))
    return refuse(
      LISTEN_ERRORS.denied,
      "not_found",
      `${target.node.kind} ${target.node.id} not found`,
      uri,
    );
  const memory = options.live?.memory ?? isolateMemory;
  const level = await memory.level(siteId, () =>
    new LiveSettingsStore(options.store.sql).level(siteId),
  );
  if (!liveAtLeast(level, "presence"))
    return refuse(
      LISTEN_ERRORS.denied,
      "live_off",
      "live presence is off on this site (a person turns it on in Site settings)",
      uri,
    );
  return { principal, run };
}

function audit(input: ListenInput, target: ActivityTarget, refusal?: ListenRefusal) {
  const entry: AuditEntry = {
    at: new Date().toISOString(),
    actor: input.principal.actor,
    siteId: target.siteId,
    tool: "subscriptions/listen",
    decision: refusal ? "deny" : "allow",
    ...(refusal ? { reason: refusal.message } : {}),
    input: { uri: target.uri },
    outcome: refusal ? "error" : "ok",
    node: { kind: target.node.kind, id: target.node.id },
    channel: "mcp",
  };
  return input.options.audit?.record(entry).catch(() => undefined);
}

/** A random listener id (per stream and target). */
const listenerId = (): string => `lsn-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;

/**
 * Authorizes every target, opens a room listener on each, and returns the session; or the
 * refusal for the first target that fails (nothing stays open then).
 */
export async function openListen(input: ListenInput): Promise<ListenSession | ListenRefusal> {
  const live = input.options.live;
  const first = input.targets[0];
  if (!live?.listen || !first)
    return refuse(
      LISTEN_ERRORS.denied,
      "unavailable",
      "this server has no live rooms to listen to",
    );
  if (input.principal.actor.kind !== "agent") return agentsOnly();
  const checked: { target: ActivityTarget; auth: Authorized }[] = [];
  for (const target of input.targets) {
    const auth = await authorizeTarget(input, target);
    await audit(input, target, "code" in auth ? auth : undefined);
    if ("code" in auth) return auth;
    checked.push({ target, auth });
  }
  const { principal, run } = (checked[0] as (typeof checked)[number]).auth;
  const actor = liveActor(principal, { run, client: clientOf(run, input.clientName) });
  if (!actor) return agentsOnly();
  return startSession({ input, live, actor, run: liveRunOf(run, undefined), checked });
}

async function startSession(o: {
  input: ListenInput;
  live: LiveRooms;
  actor: LiveActor;
  run: LiveRun | undefined;
  checked: { target: ActivityTarget }[];
}): Promise<ListenSession | ListenRefusal> {
  const { input, live, actor } = o;
  const listen = live.listen as NonNullable<LiveRooms["listen"]>;
  let ended = false;
  const closers: (() => void)[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const close = () => {
    for (const t of timers) clearTimeout(t);
    timers.length = 0;
    for (const c of closers.splice(0)) c();
  };
  const end = (reason: string) => {
    if (ended) return;
    ended = true;
    close();
    input.onEnd(reason);
  };
  for (const { target } of o.checked) {
    const opened = await withinBudget(
      () =>
        listen(target.siteId, target.node, {
          listenerId: listenerId(),
          actor,
          scopes: target.scopes,
          sink: { frames: (frames) => input.onFrames(target.uri, frames), end },
        }),
      undefined,
      OPEN_BUDGET_MS,
    );
    if (opened?.status === "open") {
      closers.push(opened.close);
      continue;
    }
    close();
    if (opened?.status === "full")
      return {
        code: LISTEN_ERRORS.capacity,
        message: `Subscription limit reached: the room listens to at most ${ROOM_LISTENER_CAP} agents`,
        data: { reason: "listen_full", uri: target.uri, limit: ROOM_LISTENER_CAP },
      };
    return refuse(
      LISTEN_ERRORS.capacity,
      "room_unavailable",
      "the live room did not answer; listen again",
      target.uri,
    );
  }
  const touch = () => {
    for (const { target } of o.checked) {
      const at = { siteId: target.siteId, node: { ...target.node } };
      const call = { tool: "listen", activity: "viewing" as const };
      void withinBudget(
        () => live.touch({ actor, at, call, ...(o.run ? { run: o.run } : {}) }),
        false,
        TOUCH_BUDGET_MS,
      );
    }
  };
  touch();
  const every = setInterval(touch, LISTEN_TOUCH_MS);
  closers.push(() => clearInterval(every));
  timers.push(setTimeout(() => end("rejoin"), LISTEN_TTL_MS));
  return { actor, close: () => end("closed") };
}
