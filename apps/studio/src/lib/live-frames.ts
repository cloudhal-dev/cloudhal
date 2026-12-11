/**
 * The live protocol as Studio reads it (RFC-0058 §2; phase A7): the server's constants, the join
 * answer, frames applied to a presence map by `seq`, the lobby's polled roll-up and the reconnect
 * backoff. Pure: `live-client.ts` drives it.
 *
 * The constants mirror `@cloudhal/core-ts/live` (`test/live-client.test.ts` pins them). Studio
 * imports that subpath for types only, so the room core and its validators stay out of the bundle.
 */
import type { LiveFrame, LivePresence } from "@cloudhal/core-contracts";
import type { LiveRun } from "@cloudhal/core-ts/live";

/** The editor schema Studio speaks; another one on the server answers `reload`. */
export const EDITOR_SCHEMA_FINGERPRINT = "live-a.1";
/** A socket client pings this often; the runtime answers `pong` without waking the room. */
export const CLIENT_PING_MS = 20_000;
export const PING_TEXT = "ping";
export const PONG_TEXT = "pong";
/** Presence frames a client sends at most per second (10). */
export const PRESENCE_GAP_MS = 100;
/** How often a lobby past its cap polls `GET …/live`. */
export const LOBBY_POLL_MS = 15_000;
/** Failed reconnects in a row after which Studio says "Offline" (it keeps trying). */
export const OFFLINE_AFTER = 3;
/** The longest wait between reconnects. */
export const MAX_BACKOFF_MS = 60_000;

/** An entry's key: one per actor per node (a lobby's entries span nodes). */
export function presenceKey(p: Pick<LivePresence, "actor" | "at">): string {
  return `${p.actor.id} ${p.at.node.kind}:${p.at.node.id}`;
}

/** The wait before reconnect attempt `n` (1-based): 1–5 s, doubling, at most a minute (§9). */
export function nextDelay(attempt: number, random: number): number {
  const first = 1_000 + random * 4_000;
  return Math.min(MAX_BACKOFF_MS, first * 2 ** Math.max(0, attempt - 1));
}

export function parseFrame(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What a join answered: a token, or why there is none. */
export type JoinAnswer =
  | {
      kind: "token";
      token: string;
      /** The site's level (`coordination` shows claims, Stop and the work board). */
      level?: string;
      /** `edit` may claim and take work; `view` only watches. */
      access?: "edit" | "view";
    }
  /** Live is off on the site, the server has no rooms, or the person may not join: REST only. */
  | { kind: "off" }
  /** The server speaks another editor schema: reload Studio. */
  | { kind: "reload" }
  /** The network or the server failed: try again later. */
  | { kind: "retry" };

export async function joinAnswer(res: Response): Promise<JoinAnswer> {
  if (res.status >= 500 && res.status !== 503) return { kind: "retry" };
  if (res.status === 429 || res.status === 408) return { kind: "retry" };
  if (!res.ok) return { kind: "off" };
  const body = (await res.json().catch(() => undefined)) as
    | { token?: unknown; fingerprint?: unknown; live?: unknown; access?: unknown }
    | undefined;
  if (!body || typeof body.token !== "string" || body.token === "") return { kind: "off" };
  if (typeof body.fingerprint === "string" && body.fingerprint !== EDITOR_SCHEMA_FINGERPRINT)
    return { kind: "reload" };
  return {
    kind: "token",
    token: body.token,
    ...(typeof body.live === "string" ? { level: body.live } : {}),
    ...(body.access === "edit" || body.access === "view" ? { access: body.access } : {}),
  };
}

const isPresence = (value: unknown): value is LivePresence => {
  const p = value as LivePresence | undefined;
  return (
    typeof p === "object" &&
    p !== null &&
    typeof p.actor?.id === "string" &&
    typeof p.at?.node?.id === "string" &&
    typeof p.activity === "string"
  );
};

/**
 * A `welcome` or `presenceDelta` applied to `presence` (a new map), with the frame's `seq`; nothing
 * for another kind, or a delta the client has seen already.
 */
export function applyFrame(
  presence: ReadonlyMap<string, LivePresence>,
  seq: number | undefined,
  frame: LiveFrame,
): { presence: Map<string, LivePresence>; seq: number } | undefined {
  if (frame.kind === "welcome") {
    const entries = Array.isArray(frame.presence) ? frame.presence.filter(isPresence) : [];
    return { presence: new Map(entries.map((p) => [presenceKey(p), p])), seq: frame.seq };
  }
  if (frame.kind !== "presenceDelta") return undefined;
  if (seq !== undefined && frame.seq <= seq) return undefined;
  const next = new Map(presence);
  for (const key of Array.isArray(frame.remove) ? frame.remove : [])
    next.delete(`${key.actorId} ${key.node.kind}:${key.node.id}`);
  for (const p of Array.isArray(frame.upsert) ? frame.upsert : [])
    if (isPresence(p)) next.set(presenceKey(p), p);
  return { presence: next, seq: frame.seq };
}

/**
 * `GET …/live`'s roll-up: everyone at node level, the open runs, when to poll again, and the
 * site's level (as a join says it, so a polling lobby knows it too).
 */
export function lobbyPresence(body: unknown): {
  presence: LivePresence[];
  runs: LiveRun[];
  pollMs?: number;
  level?: string;
} {
  const view = (body ?? {}) as {
    nodes?: unknown;
    runs?: unknown;
    pollMs?: unknown;
    live?: unknown;
  };
  const nodes = Array.isArray(view.nodes) ? (view.nodes as { presence?: unknown }[]) : [];
  const presence = nodes.flatMap((n) => (Array.isArray(n?.presence) ? n.presence : []));
  const runs = (Array.isArray(view.runs) ? view.runs : []).filter(
    (r): r is LiveRun => typeof (r as LiveRun | undefined)?.runId === "string",
  );
  const pollMs = typeof view.pollMs === "number" && view.pollMs >= 1_000 ? view.pollMs : undefined;
  return {
    presence: presence.filter(isPresence),
    runs,
    ...(pollMs ? { pollMs } : {}),
    ...(typeof view.live === "string" ? { level: view.live } : {}),
  };
}
