/**
 * The server-sent events fallback's down half (RFC-0058 §2, phase A5): a room connection relayed
 * as `text/event-stream`. The first event (`event: connection`) names the connection that the
 * up half (`POST …/frames?conn=`) must name; every other event's data is one room frame, exactly
 * as the socket would carry it. Every 20 s the relay pings the room for the client (a socket
 * client's ping) and writes a keep-alive comment. The stream ends when the room closes the
 * connection; the client then joins again. As on a socket, the connection is in the room from the
 * `connection` event on, so `presenceDelta`s may come before the `welcome` its `hello` gets; the
 * `welcome` replaces them (#831, `PresenceRoom.join`).
 */
import type { LiveNoticeFrame } from "@cloudhal/core-contracts";
import { CLIENT_PING_MS, PONG_TEXT } from "@cloudhal/core-ts/live";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { LiveStream } from "./hub.ts";

export function relayStream(c: Context, stream: LiveStream): Response {
  return streamSSE(c, async (sse) => {
    const queue: string[] = [];
    let ended = false;
    let wake: (() => void) | undefined;
    stream.onText((text) => {
      if (text === PONG_TEXT) return;
      queue.push(text);
      wake?.();
    });
    stream.onClose(() => {
      ended = true;
      wake?.();
    });
    sse.onAbort(() => {
      ended = true;
      wake?.();
    });
    try {
      await sse.writeSSE({ event: "connection", data: JSON.stringify({ conn: stream.conn }) });
      let pingAt = Date.now() + CLIENT_PING_MS;
      while (!sse.aborted) {
        while (queue.length > 0) await sse.writeSSE({ data: queue.shift() as string });
        if (ended) break;
        let timer: ReturnType<typeof setTimeout> | undefined;
        await new Promise<void>((resolve) => {
          wake = resolve;
          timer = setTimeout(resolve, Math.max(0, pingAt - Date.now()));
        });
        clearTimeout(timer);
        wake = undefined;
        if (Date.now() >= pingAt && !ended) {
          stream.ping();
          await sse.write(": keep-alive\n\n");
          pingAt = Date.now() + CLIENT_PING_MS;
        }
      }
    } finally {
      stream.close();
    }
  });
}

/** One notice as the fallback's whole answer (`live_off`, `reload`): the client acts on it. */
export function noticeStream(c: Context, code: LiveNoticeFrame["code"]): Response {
  return streamSSE(c, async (sse) => {
    const notice: LiveNoticeFrame = { schemaVersion: 1, kind: "notice", code };
    await sse.writeSSE({ data: JSON.stringify(notice) });
  });
}
