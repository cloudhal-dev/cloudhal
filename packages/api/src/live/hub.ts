/**
 * RFC-0058 §2's connections as the `/live` routes need them from a runtime (phase A5), like
 * `BuildHub`: the API authenticates, checks access and the join token, then hands the connection
 * to the runtime's rooms.
 *
 * - `@cloudhal/cloudflare` forwards to the `WorkspaceRoom` and `SiteLobby` Durable Objects with a
 *   signed actor header (`live-hub.ts` there).
 * - `@cloudhal/api/node`'s `nodeLive()` keeps the rooms in the process (`cloudhal studio`), with
 *   WebSockets over `ws`.
 *
 * The frames are the same on every runtime and both transports.
 */
import type { LiveActor, LiveNoticeFrame } from "@cloudhal/core-contracts";
import type { LiveAccess, LiveOwnGrant, LiveRole } from "@cloudhal/core-ts/live";
import type { LobbyView } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";

export type LiveNodeKind = "entry" | "page" | "menu" | "term" | "site";

/** One room: a node of a site. */
export interface LiveRoomRef {
  readonly siteId: string;
  readonly kind: LiveNodeKind;
  readonly nodeId: string;
}

/** A room, or a site's lobby. */
export type LiveTarget = { readonly room: LiveRoomRef } | { readonly lobby: string };

/** A person admitted to a room or lobby: what the join token and the session said. */
export interface LiveJoin {
  readonly actor: LiveActor;
  readonly access: LiveAccess;
  /** The join token's id: the room or lobby takes it once. */
  readonly jti: string;
  /** The connection's id (the API chooses it, so the fallback's frames can name it). */
  readonly conn: string;
  /** When the connection must rejoin (15 minutes after it joined). */
  readonly until: number;
  /** The person's role on the site (phase B: exclusive claims and takeover need editor+). */
  readonly role?: LiveRole | undefined;
  /** The site's `live` level reached `coordination` when the connection joined (phase B). */
  readonly coordination?: boolean | undefined;
  /** The person holds `forms:write` (phase C4b: their page patches may change a Form). */
  readonly formsWrite?: boolean | undefined;
  /** The site's `live` level reached `bodies` when the connection joined (phase D3). */
  readonly bodies?: boolean | undefined;
  /** Edit access only because the article is the person's own (#619): checked on every write. */
  readonly own?: LiveOwnGrant | undefined;
}

/** A fallback frame's sender: the connection, and the person it must belong to. */
export interface LiveSender {
  readonly actor: LiveActor;
  readonly access: LiveAccess;
  readonly conn: string;
}

/** A room connection for the server-sent events fallback. */
export interface LiveStream {
  readonly conn: string;
  /** Room frames as text, in order. */
  onText(listener: (text: string) => void): void;
  /** The room closed the connection (stalled, rejoin, slow_down) or the runtime lost it. */
  onClose(listener: () => void): void;
  /** The client is still there (the socket transport's 20 s ping). */
  ping(): void;
  close(): void;
}

export interface LiveHub {
  /** A WebSocket upgrade on a room or lobby; the answer is the upgrade's (101, or a refusal). */
  socket(c: Context, target: LiveTarget, join: LiveJoin): Promise<Response>;
  /** Answers an upgrade with one notice and a close (`live_off`, `reload`). */
  refuse(c: Context, code: LiveNoticeFrame["code"], closeCode: number): Promise<Response>;
  /** Joins a room for the server-sent events fallback; a `Response` is a refusal. */
  stream(ref: LiveRoomRef, join: LiveJoin): Promise<LiveStream | Response>;
  /** One client frame of a fallback connection: 204, 404, 413 or 429 (`retryAfterMs`). */
  frame(ref: LiveRoomRef, sender: LiveSender, text: string): Promise<Response>;
  /** The lobby's picture, for lists past its connection cap. */
  lobby(siteId: string): Promise<LobbyView>;
}
