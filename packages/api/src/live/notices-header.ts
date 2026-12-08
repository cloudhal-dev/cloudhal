/**
 * RFC-0058 §5 (phase C5): a page or entry write that did not go through its node's live room is
 * told to the room, which may answer notices for the writer (`merged_live`: a field both changed
 * kept the room's unsaved value, which its next checkpoint writes). A REST answer carries them in
 * the `Cloudhal-Live-Notices` header, a JSON array of `LiveNotice` (ASCII, at most 20), so every
 * route's body stays exactly as it was: a client that does not look sees nothing new.
 */
import type { LiveNotice } from "@cloudhal/core-contracts";
import { withLiveNotices } from "@cloudhal/core-ts";
import type { Context } from "hono";
import type { Env } from "../context.ts";

export const LIVE_NOTICES_HEADER = "Cloudhal-Live-Notices";
/** At most this many notices in the header. */
const LIVE_NOTICES_MAX = 20;

/** JSON with every character past ASCII escaped (header values are bytes). */
export function asciiJson(value: unknown): string {
  let out = "";
  for (const ch of JSON.stringify(value)) {
    const code = ch.charCodeAt(0);
    if (code < 0x7f) out += ch;
    else
      for (let i = 0; i < ch.length; i++)
        out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
  }
  return out;
}

/** The middleware: the request's store collects the notices; the answer carries them. */
export async function liveNoticesHeader(c: Context<Env>, next: () => Promise<void>): Promise<void> {
  const notices: LiveNotice[] = [];
  c.set(
    "store",
    withLiveNotices(c.get("store"), (n) => notices.push(...n)),
  );
  await next();
  if (notices.length === 0 || c.res.status === 101) return;
  const value = asciiJson(notices.slice(0, LIVE_NOTICES_MAX));
  try {
    c.res.headers.set(LIVE_NOTICES_HEADER, value);
  } catch {
    const res = new Response(c.res.body, c.res);
    res.headers.set(LIVE_NOTICES_HEADER, value);
    c.res = res;
  }
}
