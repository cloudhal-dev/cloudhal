/**
 * `subscriptions/listen` on `/mcp` (RFC-0058 §6a.1; MCP 2026-07-28). The SDK (2.4.0) owns the wire:
 * it checks the request envelope and headers, answers `notifications/subscriptions/acknowledged`
 * first, stamps the subscription id on every notification, sends keep-alives, and ends the stream
 * with the listen result. What it does not do is decide who may listen to what: its listen router
 * serves every stream of a handler from one bus, with no principal. So a listen request takes this
 * path before the shared handler:
 *
 * 1. The request names `subscriptions/listen` in its `Mcp-Method` header (which 2026-07-28
 *    requires and the SDK checks against the body), and the body's
 *    `notifications.resourceSubscriptions` are activity URIs (`listen-uri.ts`).
 * 2. `openListen` authorizes each like a call and opens the room listeners; a refusal is a
 *    JSON-RPC error, before any stream opens.
 * 3. A handler for this stream alone (`createMcpHandler`, modern only, one subscription) serves it
 *    over a bus of its own: the rooms' frames become `notifications/resources/updated` for the
 *    URI the client sent, the frames in `_meta["dev.cloudhal/live"]`.
 * 4. When the session ends (the 15-minute rejoin, a room's end) the handler closes the stream with
 *    the listen result; when the client goes, the SDK unsubscribes and the session closes.
 *
 * 2025-era clients never reach this: they have no `Mcp-Method` header, and the server advertises
 * `resources.subscribe` only to 2026-07-28 clients, so they are served exactly as before.
 */
import type { PolicyEngine, Principal } from "@cloudhal/agent-runtime";
import type { LiveFrame } from "@cloudhal/core-contracts";
import {
  type AuthInfo,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  type McpHttpHandler,
  type McpServerFactory,
  type ServerEvent,
  type ServerEventBus,
} from "@modelcontextprotocol/server";
import {
  LISTEN_ERRORS,
  LISTEN_TARGETS_MAX,
  type ListenInput,
  type ListenRefusal,
  type ListenSession,
  openListen,
} from "./listen.ts";
import { type ActivityTarget, parseActivityUri } from "./listen-uri.ts";

/** Where a notification carries the room's frames: `{frames: LiveFrame[]}`. */
export const LIVE_META_KEY = "dev.cloudhal/live";
/** A listen request is small; a larger body is not read here. */
const MAX_LISTEN_BODY = 64 * 1024;
/** Events kept for the stream before the SDK subscribes (the welcome, a first batch). */
const EARLY_EVENTS = 256;

export const isListenRequest = (request: Request): boolean =>
  request.method === "POST" && request.headers.get("mcp-method")?.trim() === "subscriptions/listen";

/**
 * The bus of one stream: events published before the SDK subscribes wait (the rooms may answer
 * at once), and the SDK's unsubscribe (the client went, or the stream ended) closes the session.
 */
class StreamBus implements ServerEventBus {
  #listener: ((event: ServerEvent) => void) | undefined;
  readonly #early: ServerEvent[] = [];
  #gone = false;
  readonly #leave: () => void;

  constructor(leave: () => void) {
    this.#leave = leave;
  }

  publish(event: ServerEvent): void {
    if (this.#gone) return;
    if (this.#listener) this.#listener(event);
    else if (this.#early.length < EARLY_EVENTS) this.#early.push(event);
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.#listener = listener;
    for (const event of this.#early.splice(0)) listener(event);
    return () => {
      if (this.#gone) return;
      this.#gone = true;
      this.#listener = undefined;
      this.#leave();
    };
  }
}

interface ListenMessage {
  id: string | number;
  uris: string[];
  clientName?: string | undefined;
}

/** The listen request in the body, or nothing (the shared handler answers what this is not). */
async function readListen(request: Request): Promise<ListenMessage | undefined> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_LISTEN_BODY) return undefined;
  let body: unknown;
  try {
    const text = await request.clone().text();
    if (text.length > MAX_LISTEN_BODY) return undefined;
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const b = body as { id?: unknown; method?: unknown; params?: Record<string, unknown> };
  if (b.method !== "subscriptions/listen") return undefined;
  if (typeof b.id !== "string" && typeof b.id !== "number") return undefined;
  const notifications = b.params?.notifications as { resourceSubscriptions?: unknown } | undefined;
  const list = notifications?.resourceSubscriptions;
  const uris = Array.isArray(list) ? list.filter((u): u is string => typeof u === "string") : [];
  const meta = b.params?._meta as Record<string, unknown> | undefined;
  const info = meta?.[CLIENT_INFO_META_KEY] as { name?: unknown } | undefined;
  return {
    id: b.id,
    uris,
    ...(typeof info?.name === "string" ? { clientName: info.name } : {}),
  };
}

const rpcError = (id: string | number, refusal: ListenRefusal): Response =>
  Response.json({ jsonrpc: "2.0", id, error: refusal }, { status: 200 });

function targetsOf(uris: string[]): ActivityTarget[] | ListenRefusal {
  if (uris.length > LISTEN_TARGETS_MAX)
    return {
      code: LISTEN_ERRORS.invalid,
      message: `Invalid params: at most ${LISTEN_TARGETS_MAX} resourceSubscriptions per listen`,
      data: { reason: "too_many", limit: LISTEN_TARGETS_MAX },
    };
  const targets: ActivityTarget[] = [];
  for (const uri of new Set(uris)) {
    const parsed = parseActivityUri(uri);
    if (!parsed.ok)
      return {
        code: LISTEN_ERRORS.invalid,
        message: `Invalid params: resourceSubscriptions: ${parsed.problem}`,
        data: { reason: "invalid_uri", uri: uri.slice(0, 200) },
      };
    targets.push(parsed.target);
  }
  return targets;
}

export interface ServeListenInput {
  request: Request;
  principal: Principal;
  authInfo: AuthInfo;
  /** The server factory of `/mcp` (it advertises `resources.subscribe` to modern clients). */
  factory: McpServerFactory;
  policy: PolicyEngine;
  options: ListenInput["options"];
  onerror?: ((error: Error) => void) | undefined;
  keepAliveMs?: number | undefined;
}

/**
 * Serves one listen request, or answers nothing when the body is not one (the shared handler then
 * answers it, refusals included).
 */
export async function serveListen(input: ServeListenInput): Promise<Response | undefined> {
  const message = await readListen(input.request);
  if (!message) return undefined;
  const targets = targetsOf(message.uris);
  if (!Array.isArray(targets)) return rpcError(message.id, targets);
  let session: ListenSession | undefined;
  let handler: McpHttpHandler | undefined;
  let ended = false;
  const bus = new StreamBus(() => session?.close());
  if (targets.length > 0) {
    const opened = await openListen({
      options: input.options,
      policy: input.policy,
      principal: input.principal,
      targets,
      clientName: message.clientName,
      onFrames: (uri: string, frames: LiveFrame[]) =>
        bus.publish({
          kind: "resource_updated",
          uri,
          params: { _meta: { [LIVE_META_KEY]: { frames } } },
        }),
      onEnd: () => {
        ended = true;
        void handler?.close().catch(() => undefined);
      },
    });
    if ("code" in opened) return rpcError(message.id, opened);
    session = opened;
  }
  handler = createMcpHandler(input.factory, {
    legacy: "reject",
    bus,
    maxSubscriptions: 1,
    ...(input.keepAliveMs !== undefined ? { keepAliveMs: input.keepAliveMs } : {}),
    ...(input.onerror ? { onerror: input.onerror } : {}),
  });
  const response = await handler.fetch(input.request, { authInfo: input.authInfo });
  const streaming = response.headers.get("content-type")?.includes("text/event-stream") === true;
  if (!streaming) session?.close();
  else if (ended) void handler.close().catch(() => undefined);
  return response;
}
