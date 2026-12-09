/**
 * Reading client frames (RFC-0058 §2): the size cap, JSON, and the precompiled `live-frame`
 * validator (hard rule 6: never a runtime-compiled schema). Rooms accept only the client kinds;
 * the room kinds are theirs to send.
 */

import type {
  LiveClaimFrame,
  LiveFieldSetFrame,
  LiveFrame,
  LiveHelloFrame,
  LivePatchFrame,
  LivePresenceFrame,
  LiveReleaseFrame,
  LiveStepsFrame,
  LiveStopFrame,
  LiveTakeoverFrame,
} from "@cloudhal/core-contracts";
import { isValid } from "@cloudhal/core-contracts";
import { MAX_CLIENT_FRAME_BYTES } from "./limits.ts";

/** The frames a client may send in phase A. */
export type LivePresenceClientFrame = LiveHelloFrame | LivePresenceFrame;

/** The frames a client may send from phase B on (§6): claims, takeover and Stop. */
export type LiveClaimClientFrame =
  | LiveClaimFrame
  | LiveReleaseFrame
  | LiveTakeoverFrame
  | LiveStopFrame;

/**
 * The frames a client may send from phase C on (§4): a field set and a page patch, and from
 * phase D a batch of body steps.
 */
export type LiveEditClientFrame = LiveFieldSetFrame | LivePatchFrame | LiveStepsFrame;

/** Every frame a client may send. */
export type LiveClientFrame = LivePresenceClientFrame | LiveClaimClientFrame | LiveEditClientFrame;

/** Why a client frame was not read. */
export type FrameProblem = "too_large" | "not_json" | "invalid_frame" | "not_a_client_frame";

export type ParsedFrame =
  | { ok: true; frame: LiveClientFrame }
  | { ok: false; problem: FrameProblem };

const CLIENT_KINDS: ReadonlySet<string> = new Set<LiveClientFrame["kind"]>([
  "hello",
  "presence",
  "claim",
  "release",
  "takeover",
  "stop",
  "fieldSet",
  "patch",
  "steps",
]);

const EDIT_KINDS: ReadonlySet<string> = new Set<LiveEditClientFrame["kind"]>([
  "fieldSet",
  "patch",
  "steps",
]);

/**
 * Reads one client frame, from the socket's text or an already parsed body (the server-sent
 * events fallback's `POST`). A string is measured before it is parsed.
 */
export function parseClientFrame(input: unknown): ParsedFrame {
  let data = input;
  if (typeof input === "string") {
    // UTF-16 length × 3 bounds the UTF-8 size; measure exactly only near the cap.
    if (input.length * 3 > MAX_CLIENT_FRAME_BYTES && utf8Length(input) > MAX_CLIENT_FRAME_BYTES) {
      return { ok: false, problem: "too_large" };
    }
    try {
      data = JSON.parse(input);
    } catch {
      return { ok: false, problem: "not_json" };
    }
  }
  if (!isValid("live-frame", data)) return { ok: false, problem: "invalid_frame" };
  if (!isClientFrame(data)) return { ok: false, problem: "not_a_client_frame" };
  return { ok: true, frame: data };
}

function isClientFrame(frame: LiveFrame): frame is LiveClientFrame {
  return CLIENT_KINDS.has(frame.kind);
}

/** An edit frame (`fieldSet`, `patch`; phase D's `steps`, read but acted on by no room yet). */
export function isEditFrame(frame: LiveClientFrame): frame is LiveEditClientFrame {
  return EDIT_KINDS.has(frame.kind);
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}
