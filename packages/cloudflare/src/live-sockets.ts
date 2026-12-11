/**
 * What `WorkspaceRoom` and `SiteLobby` share around their hibernatable sockets (RFC-0058 §2):
 * the runtime seam, the socket attachment, sending and closing that never throw, the `full`
 * answer, and the pacer that batches frames and wakes the object.
 */
import type { LiveNoticeFrame } from "@cloudhal/core-contracts";
import {
  FLUSH_MS,
  isLiveRole,
  isOwnGrant,
  type LiveOwnGrant,
  type LiveRole,
  ownGrantOf,
  PING_TEXT,
  PONG_TEXT,
} from "@cloudhal/core-ts/live";

/** What the objects need from the runtime; workerd's globals by default, fakes in tests. */
export interface LiveRuntime {
  pair(): [WebSocket, WebSocket];
  /** The 101 answer handing the client end to the caller (Node's `Response` cannot say 101). */
  upgrade(client: WebSocket): Response;
  /** The client's 20 s ping and its answer, given without waking the object. */
  autoResponse(): WebSocketRequestResponsePair | undefined;
}

export const workerdRuntime: LiveRuntime = {
  pair: () => {
    const p = new WebSocketPair();
    return [p[0], p[1]];
  },
  upgrade: (client) => new Response(null, { status: 101, webSocket: client }),
  autoResponse: () => new WebSocketRequestResponsePair(PING_TEXT, PONG_TEXT),
};

/**
 * A socket's attachment, kept by the runtime across hibernation (at most 2 KiB; this is ≈ 200
 * bytes). `lastAck` is the last `seq` the socket was sent, so `seq` never goes back after a wake.
 * `until` is when the join ends (RFC-0058 §2's 15-minute rejoin), `noticed` once the socket was
 * told `rejoin`.
 */
export interface Attachment {
  actorId: string;
  connId: string;
  lastAck: number;
  access?: "edit" | "view";
  until?: number;
  noticed?: boolean;
  /** Phase B: the person's role and whether the site was at `coordination` when they joined. */
  role?: LiveRole;
  coordination?: boolean;
  /** Phase C4b: the person holds `forms:write` (their page patches may change a Form). */
  formsWrite?: boolean;
  /** Phase D3: the site was at `bodies` when they joined (body steps go through the room). */
  bodies?: boolean;
  /** #619: edit access only because the article is theirs; every write is checked against it. */
  own?: LiveOwnGrant;
}

const MAX_ATTACHMENT = 2 * 1024;

export function attach(ws: WebSocket, attachment: Attachment): void {
  // Ids are short (≤ 48 characters each), so this holds by construction; checked anyway.
  if (JSON.stringify(attachment).length > MAX_ATTACHMENT) throw new Error("attachment too large");
  ws.serializeAttachment(attachment);
}

export function attachmentOf(ws: WebSocket): Attachment | undefined {
  const a = ws.deserializeAttachment() as Partial<Attachment> | null;
  if (!a || typeof a.actorId !== "string" || typeof a.connId !== "string") return undefined;
  return {
    actorId: a.actorId,
    connId: a.connId,
    lastAck: Number(a.lastAck) || 0,
    ...(a.access === "edit" || a.access === "view" ? { access: a.access } : {}),
    ...(Number.isSafeInteger(a.until) ? { until: a.until as number } : {}),
    ...(a.noticed === true ? { noticed: true } : {}),
    ...(isLiveRole(a.role) ? { role: a.role } : {}),
    ...(a.coordination === true ? { coordination: true } : {}),
    ...(a.formsWrite === true ? { formsWrite: true } : {}),
    ...(a.bodies === true ? { bodies: true } : {}),
    ...(isOwnGrant(a.own) ? { own: ownGrantOf(a.own) } : {}),
  };
}

/** Sends text; false when the socket is closing (the runtime then drops it). */
export function sendText(ws: WebSocket, text: string): boolean {
  try {
    ws.send(text);
    return true;
  } catch {
    return false;
  }
}

export function closeQuietly(ws: WebSocket, code: number, reason = ""): void {
  try {
    ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
  } catch {
    // Already closed.
  }
}

/** Sends frames and records the last `seq` in each socket's attachment. */
export function sendFrames(
  sockets: readonly WebSocket[],
  texts: readonly string[],
  seq: number,
): void {
  if (texts.length === 0) return;
  for (const ws of sockets) {
    let open = true;
    for (const text of texts) open = open && sendText(ws, text);
    const a = attachmentOf(ws);
    if (open && a && seq > a.lastAck) attach(ws, { ...a, lastAck: seq });
  }
}

/**
 * A room's batch (phase D6): each socket's own presence frames first (`views`, by connection; their
 * `seq`s come before the rest), then `frames`, which every socket gets. `lastAck` follows what
 * each socket was sent.
 */
export function sendBatch(
  sockets: readonly WebSocket[],
  views: ReadonlyMap<string, readonly { seq?: number }[]>,
  frames: readonly { seq?: number }[],
): void {
  const texts = frames.map((f) => JSON.stringify(f));
  const last = Math.max(0, ...frames.map((f) => f.seq ?? 0));
  for (const ws of sockets) {
    const a = attachmentOf(ws);
    const own = a ? views.get(a.connId) : undefined;
    if (!own && texts.length === 0) continue;
    let open = true;
    let seq = last;
    for (const f of own ?? []) {
      open = open && sendText(ws, JSON.stringify(f));
      seq = Math.max(seq, f.seq ?? 0);
    }
    for (const text of texts) open = open && sendText(ws, text);
    if (open && a && seq > a.lastAck) attach(ws, { ...a, lastAck: seq });
  }
}

/** The highest `seq` any socket was sent: where a woken object's `seq` continues. */
export const lastAckOf = (sockets: readonly WebSocket[]): number =>
  sockets.reduce((max, ws) => Math.max(max, attachmentOf(ws)?.lastAck ?? 0), 0);

export const isUpgrade = (request: Request): boolean =>
  request.headers.get("upgrade")?.toLowerCase() === "websocket";

export const problem = (status: number, error: string): Response =>
  Response.json({ error }, { status });

export const noContent = (): Response => new Response(null, { status: 204 });

/** Reads a JSON body of at most `max` characters; nothing when it is larger or not JSON. */
export async function readJson(request: Request, max: number): Promise<unknown> {
  const text = await request.text();
  if (text.length > max) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Answers an upgrade with one notice and a close, the socket accepted outside hibernation: over
 * the connection cap (§10) `full` and 1013 (try again later; the client polls instead), and the
 * `/live` routes' `live_off` and `reload`.
 */
export function refuseWith(
  runtime: LiveRuntime,
  code: LiveNoticeFrame["code"],
  closeCode: number,
): Response {
  const [client, server] = runtime.pair();
  server.accept();
  const notice: LiveNoticeFrame = { schemaVersion: 1, kind: "notice", code };
  sendText(server, JSON.stringify(notice));
  closeQuietly(server, closeCode, code);
  return runtime.upgrade(client);
}

export const refuseFull = (runtime: LiveRuntime): Response => refuseWith(runtime, "full", 1013);

/** Sets the ping's automatic answer, so pings never wake the object. */
export function autoRespond(state: DurableObjectState, runtime: LiveRuntime): void {
  const pair = runtime.autoResponse();
  if (pair) state.setWebSocketAutoResponse(pair);
}

/** Waits at most this long on a timer; longer waits go to the alarm. */
export const TIMER_HORIZON_MS = 5_000;

/**
 * When the object runs its tick: frames go out in 50 ms batches, and timers (stalls, removals,
 * roll-up refreshes, a lobby's expiries) wake it later.
 *
 * Why a timer for the batch and not the alarm: an alarm is a durable write. On Cloudflare it is
 * a storage operation, and on a workerd cluster every write is an S3 commit that output gates
 * hold replies behind (RFC-0058 §9, ≈ 3 ms). A 50 ms alarm would put one on every batch. A batch
 * is only ever queued by an event that has just woken the object, so a short timer costs
 * nothing: it keeps the object awake (not hibernating) for those few milliseconds, and the
 * object would be awake anyway. Waits under `TIMER_HORIZON_MS` (the batch, coalesced presence,
 * the one-second roll-up gap and save) use the timer; longer ones use the alarm, so a quiet
 * room hibernates and is woken only when a person might have stalled or an entry expires. The
 * alarm is moved only when the new time is earlier than the one already set: an early alarm
 * finds nothing due and sets the next.
 */
export class Pacer {
  readonly #storage: DurableObjectStorage;
  readonly #run: () => void;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #timerAt = Number.POSITIVE_INFINITY;
  #alarmAt: number | undefined;

  constructor(storage: DurableObjectStorage, run: () => void) {
    this.#storage = storage;
    this.#run = run;
  }

  /** The next batch. */
  soon(): void {
    this.at(Date.now() + FLUSH_MS);
  }

  /** Runs the tick at `when` (or a little earlier); nothing when `when` is undefined. */
  at(when: number | undefined): void {
    if (when === undefined) return;
    const now = Date.now();
    if (when - now <= TIMER_HORIZON_MS) {
      if (this.#timer !== undefined && this.#timerAt <= when) return;
      if (this.#timer !== undefined) clearTimeout(this.#timer);
      this.#timerAt = when;
      this.#timer = setTimeout(
        () => {
          this.#timer = undefined;
          this.#timerAt = Number.POSITIVE_INFINITY;
          this.#run();
        },
        Math.max(0, when - now),
      );
      return;
    }
    if (this.#alarmAt !== undefined && this.#alarmAt > now && this.#alarmAt <= when) return;
    this.#alarmAt = when;
    this.#storage.setAlarm(when).catch(() => {
      this.#alarmAt = undefined;
    });
  }

  /** The alarm fired: the next long wait sets a new one. */
  alarmed(): void {
    this.#alarmAt = undefined;
  }
}
