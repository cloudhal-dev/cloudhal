/**
 * A `WorkspaceRoom`'s side of own-only live edits (RFC-0058 §4, #619): the checks are
 * `@cloudhal/mcp-server/live-room`'s (`ownRefusal` inside field sets and body steps,
 * `ownClaimRefusal` before a claim frame), the same as Node's rooms; here they meet sockets.
 *
 * - A sender's reply goes to its socket (`replyOnSocket`). An own refusal (`not_own`,
 *   `draft_only`) is followed by `notice {code: "rejoin"}` and a 1012 close, so Studio joins
 *   again and the `/live` join judges the article anew: a viewer once it is no longer theirs.
 * - A claim frame (`claim`, `release`, `takeover`, `stop`) from a socket with an own grant waits
 *   for the article's check (`claimOnSocket`); any other socket's is taken at once, as before.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  type Coordination,
  type LiveClaimClientFrame,
  type PresenceRoom,
  receiveInRoom,
} from "@cloudhal/core-ts/live";
import {
  isOwnRefusal,
  ownClaimRefusal,
  type RoomWrites,
  takesFieldSets,
} from "@cloudhal/mcp-server/live-room";
import { type Attachment, closeQuietly, sendText } from "./live-sockets.ts";

const REJOIN = JSON.stringify({ schemaVersion: 1, kind: "notice", code: "rejoin" });

/** The sender's reply on `ws`, if any; after an own refusal, `rejoin` and a close (`left`). */
export function replyOnSocket(
  ws: WebSocket,
  reply: { kind: string; code?: string } | undefined,
  left: () => void,
): void {
  if (!reply) return;
  sendText(ws, JSON.stringify(reply));
  if (!isOwnRefusal(reply)) return;
  sendText(ws, REJOIN);
  closeQuietly(ws, 1012, "rejoin");
  left();
}

export interface ClaimOnSocket {
  ws: WebSocket;
  a: Attachment;
  actor: LiveActor;
  frame: LiveClaimClientFrame;
  room: PresenceRoom;
  coord: Coordination;
  /** The room's writes, opened if they can be (nothing without a store). */
  writes: () => RoomWrites | undefined;
  /** The socket was closed to rejoin: the room lets it go. */
  left: () => void;
}

/**
 * One claim frame on a socket (see the module comment): taken now, or (own grant) a promise that
 * settles once it was checked and taken or refused.
 */
export function claimOnSocket(input: ClaimOnSocket): Promise<void> | undefined {
  const { ws, a, actor, frame, room, coord, left } = input;
  const sender = {
    actor,
    access: a.access ?? "view",
    coordination: a.coordination === true,
    ...(a.role ? { role: a.role } : {}),
  };
  const take = () => replyOnSocket(ws, receiveInRoom(room, coord, sender, frame), left);
  if (!a.own || !takesFieldSets(sender)) return void take();
  return ownClaimRefusal(input.writes(), { actor, own: a.own }, () => room.nextSeq()).then(
    (refused) => (refused ? replyOnSocket(ws, refused, left) : take()),
  );
}
