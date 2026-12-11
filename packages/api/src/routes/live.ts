/**
 * RFC-0058 §2's connections (phase A5), mounted at `/api/sites/:siteId/live` beside the `live`
 * setting (`live-settings.ts`, `/settings`). Every route is `content:read` in `ROUTE_SCOPES`, for
 * signed-in people only (agent keys are refused on REST and use MCP), and the node must be the
 * site's (404 otherwise: tenant isolation).
 *
 * The order Studio follows:
 * 1. `POST /:kind/:nodeId/join` `{fingerprint}` (or `POST /join` for the site's lobby) →
 *    `{token, expiresAt, access, fingerprint, rejoinMs, live}` (`live`: the site's level, so
 *    Studio shows phase B's controls only at `coordination`). A POST, so the CSRF guard's Origin
 *    check applies: a page on another origin cannot mint a token, and so cannot open a socket
 *    with this person's cookie (cross-site WebSocket hijacking). The token is good for 60 s, once,
 *    for this room, this person, this access and this editor schema fingerprint. `edit` is full
 *    `content:write`, or (#619) an article the person may update under `content:write:own` or
 *    `content:draft:own`; step 2 judges that again and hands the room the grant it checks every
 *    write against.
 * 2. `GET /:kind/:nodeId?token=` with `Upgrade: websocket` (or `GET /?token=` for the lobby), or
 *    with `Accept: text/event-stream` for the fallback, whose first event names the connection.
 *    An invalid, expired, used or other room's token: 401 `join_token_invalid` (409
 *    `join_token_used` from the room). Another fingerprint: `notice {code: "reload"}`, closed.
 * 3. The fallback's frames up: `POST /:kind/:nodeId/frames?conn=` with one frame (or `ping`),
 *    the same frames as the socket's. 204, 404 `connection_unknown`, 413, 429 `slow_down`.
 * 4. Rejoin: the room says `notice {code: "rejoin"}` a minute before the join's 15 minutes end and
 *    closes then (1012); the client starts again at 1. A reconnect keeps the person's presence.
 *
 * `GET /` without an upgrade is the lobby's roll-up as JSON (`{live, seq, nodes, runs, pollMs}`),
 * which lists past the lobby's connection cap poll every 15 s. With the site's `live` off, sockets
 * get `notice {code: "live_off"}` and close, the fallback the same notice, and JSON callers 409
 * `live_off`; Studio keeps REST.
 */
import type { LiveLevel } from "@cloudhal/core-ts";
import { LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import {
  EDITOR_SCHEMA_FINGERPRINT,
  JOIN_TOKEN_TTL_MS,
  JOIN_TTL_MS,
  LOBBY_POLL_MS,
  liveId,
  lobbyKey,
  MAX_CLIENT_FRAME_BYTES,
  mintJoin,
  readJoin,
  roomKey,
} from "@cloudhal/core-ts/live";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, badRequest } from "../errors.ts";
import { requireSite } from "../governance.ts";
import {
  admissionOf,
  formsWriteOf,
  isConnId,
  joinKey,
  personActor,
  requireNode,
  roleOf,
} from "../live/admit.ts";
import type { LiveHub, LiveJoin, LiveRoomRef, LiveTarget } from "../live/hub.ts";
import { noticeStream, relayStream } from "../live/sse.ts";
import { param } from "../params.ts";

export interface LiveRouteOptions {
  /** The runtime's rooms; without them every route answers 503 `live_unavailable`. */
  readonly hub?: LiveHub | undefined;
  /** The session secret the join key derives from; a key of this process without one. */
  readonly secret?: string | Uint8Array | undefined;
}

const MAX_JOIN_BODY = 1024;

const liveOff = () =>
  apiError(409, "live_off", "live presence is off on this site; Studio uses REST as before");

function needHub(hub: LiveHub | undefined): LiveHub {
  if (!hub) throw apiError(503, "live_unavailable", "this server has no live rooms");
  return hub;
}

const isUpgrade = (c: Context) => c.req.header("upgrade")?.toLowerCase() === "websocket";
const wantsEvents = (c: Context) => (c.req.header("accept") ?? "").includes("text/event-stream");

async function levelOf(c: Context<Env>, siteId: string): Promise<LiveLevel> {
  return new LiveSettingsStore(c.get("store").sql).level(siteId);
}

/** The fingerprint a join body names (`""` when it names none: such a client must reload). */
async function joinBody(c: Context<Env>): Promise<string> {
  const text = await c.req.text();
  if (text.length > MAX_JOIN_BODY) throw badRequest("the join body is too large");
  if (text.trim() === "") return "";
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("the join body must be JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw badRequest("a JSON object is required");
  const b = body as Record<string, unknown>;
  const unknown = Object.keys(b).filter((k) => k !== "fingerprint");
  if (unknown.length > 0) throw badRequest(`unknown fields: ${unknown.join(", ")}`);
  if (b.fingerprint === undefined) return "";
  if (typeof b.fingerprint !== "string" || b.fingerprint.length > 64)
    throw badRequest("fingerprint must be a string of at most 64 characters");
  return b.fingerprint;
}

export function liveRoutes(options: LiveRouteOptions): Hono<Env> {
  const { hub, secret } = options;

  /** Step 1: a join token for a node's room (`ref`) or, without one, the site's lobby. */
  async function join(c: Context<Env>, node?: { kind: string; id: string }) {
    needHub(hub);
    const site = await requireSite(c);
    const actor = personActor(c);
    const ref = node ? await requireNode(c, site.id, node.kind, node.id) : undefined;
    const key = ref ? roomKey(ref) : lobbyKey(site.id);
    const fingerprint = await joinBody(c);
    const level = await levelOf(c, site.id);
    if (!liveAtLeast(level, "presence")) throw liveOff();
    const { access } = await admissionOf(c, ref);
    const exp = Date.now() + JOIN_TOKEN_TTL_MS;
    const token = await mintJoin(await joinKey(secret), {
      jti: liveId(),
      room: key,
      actorId: actor.id,
      access,
      fingerprint,
      exp,
    });
    return c.json({
      token,
      expiresAt: new Date(exp).toISOString(),
      access,
      fingerprint: EDITOR_SCHEMA_FINGERPRINT,
      rejoinMs: JOIN_TTL_MS,
      live: level,
    });
  }

  /**
   * Step 2's checks: the token's claims for `room` and this person, as a `LiveJoin`, or the
   * answer that ends the request (401, or a `reload` notice).
   */
  async function admit(
    c: Context<Env>,
    target: LiveRoomRef | string,
    level: LiveLevel = "presence",
  ): Promise<LiveJoin | Response> {
    const h = needHub(hub);
    const actor = personActor(c);
    const now = Date.now();
    const ref = typeof target === "string" ? undefined : target;
    const room = ref ? roomKey(ref) : (target as string);
    const claims = await readJoin(await joinKey(secret), c.req.query("token"), now);
    if (!claims || claims.room !== room || claims.actorId !== actor.id)
      throw apiError(401, "join_token_invalid", "ask for a new join token (POST …/join)");
    if (ref && claims.fingerprint !== EDITOR_SCHEMA_FINGERPRINT)
      return isUpgrade(c) ? h.refuse(c, "reload", 1000) : noticeStream(c, "reload");
    // Access only narrows: a person who lost `content:write` (or, #619, whose article is no longer
    // theirs) since the token was minted views. An own grant is judged now, on the stored article.
    const { access, own } =
      claims.access === "edit"
        ? await admissionOf(c, ref)
        : { access: "view" as const, own: undefined };
    const role = roleOf(c);
    return {
      actor,
      access,
      ...(own ? { own } : {}),
      jti: claims.jti,
      conn: liveId(),
      until: now + JOIN_TTL_MS,
      // Phase B: claims need the person's role and the site at `coordination` (§6, §11).
      coordination: liveAtLeast(level, "coordination"),
      ...(role ? { role } : {}),
      // C4b: a page patch that adds or changes a Form needs `forms:write` (RFC-0053 §6).
      ...(formsWriteOf(c) ? { formsWrite: true } : {}),
      // D3: live bodies go through the room only on a site at `bodies`.
      ...(liveAtLeast(level, "bodies") ? { bodies: true } : {}),
    };
  }

  /** Step 2 for a room: a socket, or the server-sent events fallback. */
  async function roomRoute(c: Context<Env>) {
    const h = needHub(hub);
    const site = await requireSite(c);
    const ref = await requireNode(c, site.id, param(c, "kind"), param(c, "nodeId"));
    const upgrade = isUpgrade(c);
    if (!upgrade && !wantsEvents(c))
      throw apiError(426, "websocket_expected", "open a WebSocket or ask for text/event-stream");
    const level = await levelOf(c, site.id);
    if (!liveAtLeast(level, "presence"))
      return upgrade ? h.refuse(c, "live_off", 1000) : noticeStream(c, "live_off");
    const join = await admit(c, ref, level);
    if (join instanceof Response) return join;
    if (upgrade) return h.socket(c, { room: ref } satisfies LiveTarget, join);
    const stream = await h.stream(ref, join);
    return stream instanceof Response ? stream : relayStream(c, stream);
  }

  /** Step 3: one frame of a fallback connection. */
  async function framesRoute(c: Context<Env>) {
    const h = needHub(hub);
    const site = await requireSite(c);
    const ref: LiveRoomRef = await requireNode(c, site.id, param(c, "kind"), param(c, "nodeId"));
    const actor = personActor(c);
    const conn = c.req.query("conn");
    if (!isConnId(conn)) throw badRequest("conn names the connection (the stream's first event)");
    if (!liveAtLeast(await levelOf(c, site.id), "presence")) throw liveOff();
    const text = await c.req.text();
    if (text.length > MAX_CLIENT_FRAME_BYTES)
      throw apiError(413, "frame_too_large", "a frame is at most 256 KiB");
    return h.frame(ref, { actor, access: (await admissionOf(c, ref)).access, conn }, text);
  }

  /** The site's lobby: a list's socket, or its roll-up as JSON. */
  async function lobbyRoute(c: Context<Env>) {
    const site = await requireSite(c);
    personActor(c);
    const level = await levelOf(c, site.id);
    const on = liveAtLeast(level, "presence");
    const h = needHub(hub);
    if (isUpgrade(c)) {
      if (!on) return h.refuse(c, "live_off", 1000);
      const join = await admit(c, lobbyKey(site.id));
      if (join instanceof Response) return join;
      return h.socket(c, { lobby: site.id }, join);
    }
    if (!on) throw liveOff();
    const view = await h.lobby(site.id);
    return c.json({ live: level, ...view, pollMs: LOBBY_POLL_MS });
  }

  return new Hono<Env>()
    .get("/", lobbyRoute)
    .post("/join", (c) => join(c))
    .post("/:kind/:nodeId/join", (c) => join(c, { kind: param(c, "kind"), id: param(c, "nodeId") }))
    .get("/:kind/:nodeId", roomRoute)
    .post("/:kind/:nodeId/frames", framesRoute);
}
