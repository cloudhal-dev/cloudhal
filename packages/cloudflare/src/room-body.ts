/**
 * A `WorkspaceRoom`'s side of live bodies (RFC-0058 §4, phase D3) and of what follows a `welcome`:
 * the body room's rules are `@cloudhal/mcp-server/live-room`'s (`stepsInRoom`, `bodyHello`,
 * `bodyFrames`), the same as Node's rooms; here they meet sockets and their attachments.
 *
 * - A `welcome` on an entry's room at `bodies` carries the body (`body {version, doc?}`); an
 *   editor whose room has no live body yet (a room woken after hibernation) loads it first. The
 *   `bodySteps` a returning client catches up with follow it, then the unsaved field values and
 *   page draft (C4a, C4b).
 * - Body frames are routed: the sender's `accepted` to its socket, the `bodySteps` to every other
 *   one, with the same `seq`; each socket's `lastAck` follows what it was sent.
 */
import type {
  LiveActor,
  LiveFrame,
  LiveHelloFrame,
  LiveStepsFrame,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import {
  bodyFrameReaches,
  bodyHello,
  type NumberedBodyFrame,
  type RoomSide,
  readyBody,
  type StepsSender,
  stepsInRoom,
  takesSteps,
  unsavedFrames,
  unsavedPageFrames,
} from "@cloudhal/mcp-server/live-room";
import { type Attachment, attach, attachmentOf, sendText } from "./live-sockets.ts";
import { replyOnSocket } from "./room-own.ts";

/** The sender of a socket's frames (steps, field sets, patches), as its attachment says. */
export const senderOf = (a: Attachment, actor: LiveActor): StepsSender => ({
  actor,
  connId: a.connId,
  access: a.access ?? "view",
  coordination: a.coordination === true,
  formsWrite: a.formsWrite === true,
  bodies: a.bodies === true,
  ...(a.own ? { own: a.own } : {}),
});

/**
 * One `steps` frame on `ws` (see `stepsInRoom`); the sender alone hears a refusal now, and an own
 * refusal (#619) makes it rejoin (`left`).
 */
export async function stepsOnSocket(input: {
  ws: WebSocket;
  side: RoomSide;
  sender: StepsSender;
  frame: LiveStepsFrame;
  left: () => void;
}): Promise<void> {
  const { ws, side, sender, frame, left } = input;
  // A room built again after hibernation holds no body until an editor's frame asks for it.
  if (!side.writes.body.live) await readyBody(side.writes, sender);
  replyOnSocket(ws, await stepsInRoom(side, sender, frame), left);
}

/** The answer to a `hello` (see the module comment); `side` when the room has writes. */
export async function sendWelcome(input: {
  ws: WebSocket;
  a: Attachment;
  sender: StepsSender;
  reply: LiveWelcomeFrame;
  hello: LiveHelloFrame | undefined;
  side: RoomSide | undefined;
}): Promise<void> {
  const { ws, a, side } = input;
  const nextSeq = () => (side as RoomSide).room.nextSeq();
  let reply = input.reply;
  let after: LiveFrame[] = [];
  if (side && input.hello && side.at.node.kind === "entry" && input.sender.bodies) {
    if (!side.writes.body.live && takesSteps(input.sender))
      await readyBody(side.writes, input.sender);
    const { body, frames } = bodyHello(side.writes, input.hello, nextSeq);
    if (body) reply = { ...reply, body };
    after = frames;
  }
  if (side)
    after = [
      ...after,
      ...unsavedFrames(side.writes, nextSeq),
      ...unsavedPageFrames(side.writes, nextSeq),
    ];
  sendText(ws, JSON.stringify(reply));
  const now = attachmentOf(ws) ?? a;
  attach(ws, { ...now, lastAck: Math.max(now.lastAck, reply.seq) });
  for (const frame of after) sendText(ws, JSON.stringify(frame));
}

/** The batch's body frames, each to the sockets it reaches; `lastAck` follows. */
export function sendBodyFrames(
  people: readonly WebSocket[],
  frames: readonly NumberedBodyFrame[],
): void {
  if (frames.length === 0) return;
  for (const ws of people) {
    const a = attachmentOf(ws);
    if (!a) continue;
    let open = true;
    let last = 0;
    for (const routed of frames) {
      if (!bodyFrameReaches(routed, a.connId)) continue;
      open = open && sendText(ws, JSON.stringify(routed.frame));
      last = Math.max(last, routed.frame.seq ?? 0);
    }
    if (open && last > a.lastAck) attach(ws, { ...a, lastAck: last });
  }
}

/** True when no socket but `leaving` takes body steps: the body is checkpointed and closed. */
export const lastEditor = (people: readonly WebSocket[], leaving: WebSocket): boolean =>
  !people.some((ws) => {
    if (ws === leaving) return false;
    const a = attachmentOf(ws);
    return (
      a !== undefined &&
      takesSteps({
        access: a.access ?? "view",
        coordination: a.coordination === true,
        bodies: a.bodies === true,
      })
    );
  });
