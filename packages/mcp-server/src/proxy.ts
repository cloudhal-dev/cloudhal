/**
 * A stdio ↔ `/mcp` proxy (RFC-0058 B5, #588): `cloudhal mcp --remote <origin>` and `cloudhal mcp`
 * in local mode (a running `cloudhal studio`) both run it. Each newline-delimited JSON-RPC message
 * on stdin is POSTed to `/mcp`; each message of the answer (JSON, or the events of an SSE stream,
 * a `subscriptions/listen` stream included) is written to stdout as one line. So a listen stream's
 * `notifications/resources/updated` reach the stdio client as resource notifications.
 *
 * - **Headers.** A 2026-07-28 message (its `_meta` names the protocol version) gets
 *   `MCP-Protocol-Version`, `Mcp-Method` and, where the spec takes one, `Mcp-Name`; a 2025-era
 *   client's messages get the version its `initialize` settled and the `Mcp-Session-Id` the
 *   server set, if any.
 * - **Credentials** are the caller's `headers` (a bearer key, or the local token). They are sent
 *   only to `url` and never written anywhere: errors name the HTTP status, not the request.
 * - **Cancellation.** `notifications/cancelled` aborts the named request's fetch (closing a listen
 *   stream) and is forwarded too.
 * - **End.** When stdin ends, open listen streams are closed, other answers still written, and
 *   `runProxy` resolves.
 *
 * Web-standard only (`fetch`, streams), so the module has no Node imports.
 */
import { readLines, readSseData } from "./proxy-sse.ts";

const PROTOCOL_VERSION_META = "io.modelcontextprotocol/protocolVersion";
const NAME_SOURCES: Readonly<Record<string, string>> = {
  "tools/call": "name",
  "prompts/get": "name",
  "resources/read": "uri",
  "tasks/get": "taskId",
  "tasks/update": "taskId",
  "tasks/cancel": "taskId",
};
/** The JSON-RPC error the proxy answers with when `/mcp` cannot answer. */
export const PROXY_ERROR = -32000;

export interface ProxyOptions {
  /** The `/mcp` endpoint. */
  url: string;
  /** Sent with every request: `authorization` or the local token. Never logged. */
  headers: Record<string, string>;
  input: AsyncIterable<Uint8Array | string>;
  /** Writes one message (a line without its newline). */
  write(line: string): void;
  /** A problem worth a line on stderr; never carries a credential. */
  warn?: ((message: string) => void) | undefined;
  fetch?: typeof fetch | undefined;
}

type Id = string | number;
interface Message {
  id?: Id;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
}

const isAscii = (text: string) => {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7e) return false;
  return true;
};

/** A header value: plain when printable ASCII, else the spec's Base64 sentinel. */
function headerValue(text: string): string {
  if (isAscii(text) && text.trim() === text) return text;
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `=?base64?${btoa(bin)}?=`;
}

class Session {
  version: string | undefined;
  sessionId: string | undefined;
  /** A 2025-era `initialize` in flight: later messages wait for its session id. */
  initializing: Promise<void> | undefined;
  readonly open = new Map<string, AbortController>();
  /** Open `subscriptions/listen` requests: they never end by themselves. */
  readonly listens = new Set<string>();
}

function headersFor(message: Message, session: Session, base: Record<string, string>) {
  const headers: Record<string, string> = {
    ...base,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const meta = message.params?._meta as Record<string, unknown> | undefined;
  const modern = typeof meta?.[PROTOCOL_VERSION_META] === "string";
  const version = modern ? (meta?.[PROTOCOL_VERSION_META] as string) : session.version;
  if (version) headers["mcp-protocol-version"] = headerValue(version);
  if (modern && message.method) {
    headers["mcp-method"] = message.method;
    const field = NAME_SOURCES[message.method];
    const name = field ? message.params?.[field] : undefined;
    if (typeof name === "string") headers["mcp-name"] = headerValue(name);
  }
  if (!modern && session.sessionId) headers["mcp-session-id"] = session.sessionId;
  return headers;
}

const errorLine = (id: Id, message: string) =>
  JSON.stringify({ jsonrpc: "2.0", id, error: { code: PROXY_ERROR, message } });

/** What a status means for the person reading the client's error. */
function statusText(status: number): string {
  if (status === 401) return "the server refused the credentials (401): check the agent key";
  if (status === 403) return "the key may not do this (403)";
  if (status === 404) return "no MCP endpoint at this address (404)";
  return `the server answered ${status}`;
}

/** Writes every message of an answer; notes an `initialize` result's version. */
async function relay(response: Response, message: Message, session: Session, o: ProxyOptions) {
  const type = response.headers.get("content-type") ?? "";
  const note = (text: string) => {
    if (message.method === "initialize" && message.id !== undefined) {
      try {
        const parsed = JSON.parse(text) as Message;
        const version = parsed.result?.protocolVersion;
        if (parsed.id === message.id && typeof version === "string") session.version = version;
      } catch {
        // not JSON: written as it came
      }
    }
    o.write(text);
  };
  if (type.includes("text/event-stream") && response.body) {
    for await (const data of readSseData(response.body)) note(data);
    return true;
  }
  if (type.includes("json")) {
    const text = await response.text();
    if (text.trim() === "") return response.ok;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false;
    }
    const all = Array.isArray(parsed) ? parsed : [parsed];
    for (const one of all) note(JSON.stringify(one));
    return true;
  }
  await response.body?.cancel().catch(() => undefined);
  return response.ok;
}

async function send(raw: string, message: Message, session: Session, o: ProxyOptions) {
  const doFetch = o.fetch ?? fetch;
  const controller = new AbortController();
  const key = message.id !== undefined && message.method ? String(message.id) : undefined;
  if (key) session.open.set(key, controller);
  if (key && message.method === "subscriptions/listen") session.listens.add(key);
  try {
    const response = await doFetch(o.url, {
      method: "POST",
      headers: headersFor(message, session, o.headers),
      body: raw,
      signal: controller.signal,
    });
    const sid = response.headers.get("mcp-session-id");
    if (sid && message.method === "initialize") session.sessionId = sid;
    const answered = await relay(response, message, session, o);
    if (!answered && key) o.write(errorLine(message.id as Id, statusText(response.status)));
  } catch (error) {
    if (controller.signal.aborted) return;
    if (key) o.write(errorLine(message.id as Id, "the MCP server could not be reached"));
    o.warn?.(`cloudhal mcp: ${(error as Error).name} talking to the server`);
  } finally {
    if (key) {
      session.open.delete(key);
      session.listens.delete(key);
    }
  }
}

/** Aborts a cancelled request's fetch (a listen stream closes with it). */
function cancel(message: Message, session: Session) {
  if (message.method !== "notifications/cancelled") return;
  const id = message.params?.requestId;
  if (typeof id === "string" || typeof id === "number") session.open.get(String(id))?.abort();
}

/**
 * Runs until `input` ends; then closes the open listen streams, waits for the other requests'
 * answers and resolves.
 */
export async function runProxy(o: ProxyOptions): Promise<void> {
  const session = new Session();
  const pending = new Set<Promise<void>>();
  const lines = readLines(o.input, () =>
    o.warn?.("cloudhal mcp: a message over 4 MiB was dropped"),
  );
  for await (const line of lines) {
    if (line.trim() === "") continue;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      o.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }),
      );
      continue;
    }
    cancel(message, session);
    if (session.initializing) await session.initializing;
    const sent = send(line, message, session, o);
    if (message.method === "initialize") session.initializing = sent;
    pending.add(sent);
    void sent.finally(() => pending.delete(sent));
  }
  for (const key of session.listens) session.open.get(key)?.abort();
  await Promise.allSettled([...pending]);
}
