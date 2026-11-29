/**
 * #291: the SMTP client behind the self-host image's `EMAIL` binding (RFC-0047 §6). The admin
 * Worker calls `env.EMAIL.send({ to, from, subject, text, html?, headers? })`, the structured send
 * of Cloudflare's `send_email` binding. On self-host, `EMAIL` is a service binding to the SMTP
 * sender Worker (`smtp-service.ts`), whose `send` runs `sendMail` here.
 *
 * - **Encrypted only.** `smtp://` means STARTTLS: a server that does not offer it is refused before
 *   anything else is sent, credentials included. `smtps://` means TLS from the first byte. There is
 *   no plain mode.
 * - **Bounded.** Each reply has a deadline, and so does each attempt. A connection failure, a
 *   timeout or a 4xx reply is retried after each of `delaysMs`; a 5xx reply is final.
 * - **Logs carry no bodies and no credentials.** One line per attempt: the recipient's domain, the
 *   server, the outcome, and the first line of the server's reply when it refused.
 *
 * Self-contained on purpose: no imports, so the config can embed this file as a Worker module
 * (compiled `.js` in the image, type-stripped `.ts` from a checkout) and tests can import it.
 */

export interface SmtpTarget {
  host: string;
  port: number;
  /** `starttls` for `smtp://`, `implicit` for `smtps://`. */
  tls: "starttls" | "implicit";
  user?: string;
  pass?: string;
}

/** The structured message of the `send_email` binding (`@cloudhal/cloudflare`'s `mail.ts`). */
export interface StructuredMail {
  to: string;
  from: { email: string; name?: string };
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

/** The part of a `cloudflare:sockets` Socket the client uses. */
export interface SmtpSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): unknown;
  startTls(): SmtpSocket;
}

export type SmtpConnect = (
  address: { hostname: string; port: number },
  options: { secureTransport: "on" | "starttls"; allowHalfOpen: boolean },
) => SmtpSocket;

export interface SendMailOptions {
  /** `CLOUDHAL_SMTP_URL`. */
  url: string;
  /** `CLOUDHAL_MAIL_FROM`: the one sender address allowed. */
  from: string;
  /** The name this client gives in `EHLO`. */
  helo: string;
  connect: SmtpConnect;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Waits before the 2nd, 3rd, … attempt. */
  delaysMs?: readonly number[];
  replyTimeoutMs?: number;
  attemptTimeoutMs?: number;
}

export const DEFAULT_DELAYS_MS: readonly number[] = [1000, 3000];
const REPLY_TIMEOUT_MS = 10_000;
const ATTEMPT_TIMEOUT_MS = 20_000;
const MAX_LINE = 4096;
const MAX_REPLY_LINES = 100;

/** A failed send. `code` matches `MailError`'s `E_…` format; `transient` sends are retried. */
export class SmtpError extends Error {
  code: string;
  transient: boolean;
  constructor(code: string, message: string, transient: boolean) {
    super(`${code}: ${message}`);
    this.name = "SmtpError";
    this.code = code;
    this.transient = transient;
  }
}

/** `smtp://user:password@host:587` (STARTTLS) or `smtps://…@host:465` (implicit TLS). */
export function parseSmtpUrl(raw: string): SmtpTarget {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    // never the value: it may hold a password
    throw new Error(
      "CLOUDHAL_SMTP_URL is not a URL: smtp://user:password@host:587 (STARTTLS) or smtps://user:password@host:465",
    );
  }
  const tls = url.protocol === "smtp:" ? "starttls" : url.protocol === "smtps:" ? "implicit" : "";
  if (tls === "")
    throw new Error(
      "CLOUDHAL_SMTP_URL: the scheme is smtp:// (STARTTLS) or smtps:// (implicit TLS); there is no unencrypted mode",
    );
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (host === "") throw new Error("CLOUDHAL_SMTP_URL has no host");
  if ((url.pathname !== "" && url.pathname !== "/") || url.search !== "" || url.hash !== "")
    throw new Error("CLOUDHAL_SMTP_URL takes no path, query or fragment");
  const port = url.port === "" ? (tls === "starttls" ? 587 : 465) : Number(url.port);
  const user = decodeURIComponent(url.username);
  const pass = decodeURIComponent(url.password);
  if (pass !== "" && user === "") throw new Error("CLOUDHAL_SMTP_URL has a password but no user");
  return { host, port, tls, ...(user !== "" ? { user, pass } : {}) };
}

/** A plain `local@domain`: no whitespace, line breaks, `<`, `>` or `"`, at most 254 characters. */
export function plainAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 254) return false;
  for (const c of value) if (c <= " " || c === "<" || c === ">" || c === '"') return false;
  const at = value.indexOf("@");
  if (at < 1 || value.indexOf("@", at + 1) !== -1) return false;
  return value.slice(at + 2, -1).includes(".");
}

const encoder = new TextEncoder();

function base64(text: string): string {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function wrap(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join("\r\n");
}

const oneLine = (s: string) =>
  s
    .split("")
    .map((c) => (c === "\r" || c === "\n" || c === "\t" ? " " : c))
    .join("")
    .trim();

/** RFC 2047: printable ASCII as is, anything else as UTF-8 encoded words of at most 76 bytes. */
export function encodeHeader(value: string): string {
  const v = oneLine(value);
  let ascii = true;
  for (const c of v) if (c < " " || c > "~") ascii = false;
  if (ascii) return v;
  const chars = Array.from(v);
  const words: string[] = [];
  for (let i = 0; i < chars.length; i += 12)
    words.push(`=?UTF-8?B?${base64(chars.slice(i, i + 12).join(""))}?=`);
  return words.join("\r\n ");
}

function fromHeader(email: string, name: string | undefined): string {
  const n = name === undefined ? "" : oneLine(name);
  if (n === "") return `<${email}>`;
  const encoded = encodeHeader(n);
  const quoted = encoded === n ? `"${n.split("\\").join("\\\\").split('"').join('\\"')}"` : encoded;
  return `${quoted} <${email}>`;
}

const RESERVED = new Set([
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
]);

function extraHeaders(headers: Record<string, string> | undefined): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (RESERVED.has(name.toLowerCase()) || typeof value !== "string") continue;
    let ok = name.length > 0 && name.length <= 64;
    for (const c of name)
      if (
        !((c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c === "-")
      )
        ok = false;
    if (ok) out.push(`${name}: ${encodeHeader(value)}`);
  }
  return out;
}

const part = (type: string, text: string) =>
  `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(base64(text))}`;

/** The RFC 5322 message, CRLF line ends, before dot-stuffing. */
export function buildMessage(
  mail: StructuredMail,
  opts: { messageId: string; date: Date; boundary: string },
): string {
  const head = [
    `From: ${fromHeader(mail.from.email, mail.from.name)}`,
    `To: <${mail.to}>`,
    `Subject: ${encodeHeader(mail.subject)}`,
    `Date: ${opts.date.toUTCString()}`,
    `Message-ID: ${opts.messageId}`,
    "MIME-Version: 1.0",
    ...extraHeaders(mail.headers),
  ];
  if (!mail.html) return `${head.join("\r\n")}\r\n${part("text/plain", mail.text)}\r\n`;
  const b = opts.boundary;
  return `${head.join("\r\n")}\r\nContent-Type: multipart/alternative; boundary="${b}"\r\n\r\n--${b}\r\n${part("text/plain", mail.text)}\r\n--${b}\r\n${part("text/html", mail.html)}\r\n--${b}--\r\n`;
}

/** RFC 5321 §4.5.2: a line that starts with "." gets one more. */
export function dotStuff(message: string): string {
  return message
    .split("\r\n")
    .map((l) => (l.startsWith(".") ? `.${l}` : l))
    .join("\r\n");
}

interface Reply {
  code: number;
  lines: string[];
}

/** One SMTP conversation on one socket, every read bounded. */
class Conversation {
  #socket: SmtpSocket;
  #reader: ReadableStreamDefaultReader<Uint8Array>;
  #writer: WritableStreamDefaultWriter<Uint8Array>;
  #decoder = new TextDecoder();
  #buffer = "";
  #timeout: number;

  constructor(socket: SmtpSocket, timeout: number) {
    this.#socket = socket;
    this.#reader = socket.readable.getReader();
    this.#writer = socket.writable.getWriter();
    this.#timeout = timeout;
  }

  async #line(): Promise<string> {
    for (;;) {
      const end = this.#buffer.indexOf("\n");
      if (end !== -1) {
        const line = this.#buffer.slice(0, end);
        this.#buffer = this.#buffer.slice(end + 1);
        return line.endsWith("\r") ? line.slice(0, -1) : line;
      }
      if (this.#buffer.length > MAX_LINE)
        throw new SmtpError("E_SMTP_PROTOCOL", "the server sent an overlong line", true);
      const { value, done } = await this.#reader.read();
      if (done) throw new SmtpError("E_SMTP_CONNECT", "the server closed the connection", true);
      this.#buffer += this.#decoder.decode(value, { stream: true });
    }
  }

  async #reply(): Promise<Reply> {
    const lines: string[] = [];
    for (;;) {
      const line = await this.#line();
      const code = Number(line.slice(0, 3));
      if (
        !/^\d{3}$/.test(line.slice(0, 3)) ||
        (line.length > 3 && line[3] !== " " && line[3] !== "-")
      )
        throw new SmtpError("E_SMTP_PROTOCOL", "the server's reply is not SMTP", true);
      lines.push(line.slice(4));
      if (line[3] !== "-") return { code, lines };
      if (lines.length >= MAX_REPLY_LINES)
        throw new SmtpError("E_SMTP_PROTOCOL", "the server's reply is too long", true);
    }
  }

  /** The next reply within the deadline; `ok` lists the codes that continue the conversation. */
  async expect(step: string, ok: readonly number[]): Promise<Reply> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new SmtpError("E_SMTP_TIMEOUT", `no reply to ${step} in time`, true)),
        this.#timeout,
      );
    });
    try {
      const reply = await Promise.race([this.#reply(), deadline]);
      if (ok.includes(reply.code)) return reply;
      const said = oneLine(reply.lines[0] ?? "").slice(0, 160);
      if (reply.code >= 400 && reply.code < 500)
        throw new SmtpError("E_SMTP_TEMPORARY", `${step}: ${reply.code} ${said}`, true);
      const code = step === "AUTH" ? "E_SMTP_AUTH" : "E_SMTP_REJECTED";
      throw new SmtpError(code, `${step}: ${reply.code} ${said}`, false);
    } finally {
      clearTimeout(timer);
    }
  }

  async send(line: string): Promise<void> {
    await this.#writer.write(encoder.encode(`${line}\r\n`));
  }

  async sendRaw(data: string): Promise<void> {
    await this.#writer.write(encoder.encode(data));
  }

  /** STARTTLS: the same connection, encrypted; reads and writes go through the new socket. */
  upgrade(): void {
    this.#reader.releaseLock();
    this.#writer.releaseLock();
    this.#socket = this.#socket.startTls();
    this.#reader = this.#socket.readable.getReader();
    this.#writer = this.#socket.writable.getWriter();
    this.#buffer = "";
  }

  close(): void {
    try {
      this.#socket.close();
    } catch {
      // already closed
    }
  }
}

const capabilities = (reply: Reply) => reply.lines.slice(1).map((l) => l.toUpperCase());

async function transaction(
  target: SmtpTarget,
  mail: StructuredMail,
  opts: SendMailOptions,
  data: string,
): Promise<void> {
  const socket = opts.connect(
    { hostname: target.host, port: target.port },
    { secureTransport: target.tls === "implicit" ? "on" : "starttls", allowHalfOpen: false },
  );
  const c = new Conversation(socket, opts.replyTimeoutMs ?? REPLY_TIMEOUT_MS);
  try {
    await c.expect("the greeting", [220]);
    await c.send(`EHLO ${opts.helo}`);
    let caps = capabilities(await c.expect("EHLO", [250]));
    if (target.tls === "starttls") {
      if (!caps.some((l) => l === "STARTTLS" || l.startsWith("STARTTLS ")))
        throw new SmtpError(
          "E_SMTP_TLS_UNAVAILABLE",
          "the server does not offer STARTTLS, and Cloudhal never sends over an unencrypted connection",
          false,
        );
      await c.send("STARTTLS");
      await c.expect("STARTTLS", [220]);
      c.upgrade();
      await c.send(`EHLO ${opts.helo}`);
      caps = capabilities(await c.expect("EHLO", [250]));
    }
    if (target.user !== undefined) {
      const auth = caps.find((l) => l.startsWith("AUTH ") || l.startsWith("AUTH="));
      const mechanisms = (auth ?? "").slice(5).split(" ");
      if (mechanisms.includes("PLAIN")) {
        await c.send(`AUTH PLAIN ${base64(`\u0000${target.user}\u0000${target.pass ?? ""}`)}`);
        await c.expect("AUTH", [235]);
      } else if (mechanisms.includes("LOGIN")) {
        await c.send("AUTH LOGIN");
        await c.expect("AUTH", [334]);
        await c.send(base64(target.user));
        await c.expect("AUTH", [334]);
        await c.send(base64(target.pass ?? ""));
        await c.expect("AUTH", [235]);
      } else
        throw new SmtpError("E_SMTP_AUTH", "the server offers neither AUTH PLAIN nor LOGIN", false);
    }
    await c.send(`MAIL FROM:<${mail.from.email}>`);
    await c.expect("MAIL FROM", [250]);
    await c.send(`RCPT TO:<${mail.to}>`);
    await c.expect("RCPT TO", [250, 251]);
    await c.send("DATA");
    await c.expect("DATA", [354]);
    await c.sendRaw(`${dotStuff(data)}.\r\n`);
    await c.expect("the message", [250]);
    await c.send("QUIT");
    await c.expect("QUIT", [221]).catch(() => undefined);
  } finally {
    c.close();
  }
}

function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new SmtpError("E_SMTP_TIMEOUT", `the attempt took longer than ${ms} ms`, true)),
      ms,
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

function asSmtpError(e: unknown): SmtpError {
  if (e instanceof SmtpError) return e;
  // connection refused, DNS, TLS handshake: the runtime's own error, which names no secret
  const message = e instanceof Error ? e.message : String(e);
  return new SmtpError("E_SMTP_CONNECT", oneLine(message).slice(0, 160), true);
}

/** Sends `mail` through the server of `opts.url`; resolves with its Message-ID. */
export async function sendMail(
  mail: StructuredMail,
  opts: SendMailOptions,
): Promise<{ messageId: string }> {
  const target = parseSmtpUrl(opts.url);
  if (!plainAddress(mail?.to))
    throw new SmtpError("E_SMTP_ADDRESS", "the recipient is not a plain address", false);
  if (!plainAddress(mail.from?.email) || mail.from.email.toLowerCase() !== opts.from.toLowerCase())
    throw new SmtpError("E_SMTP_SENDER", "only CLOUDHAL_MAIL_FROM may send", false);
  const domain = mail.from.email.slice(mail.from.email.indexOf("@") + 1);
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const data = buildMessage(
    { ...mail, subject: mail.subject ?? "", text: mail.text ?? "" },
    { messageId, date: new Date(), boundary: `cloudhal-${crypto.randomUUID()}` },
  );
  const log = opts.log ?? (() => undefined);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const delays = opts.delaysMs ?? DEFAULT_DELAYS_MS;
  const rcpt = `…@${mail.to.slice(mail.to.indexOf("@") + 1)}`;
  const via = `${target.host}:${target.port} (${target.tls === "implicit" ? "TLS" : "STARTTLS"})`;
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      await bounded(
        transaction(target, mail, opts, data),
        opts.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS,
      );
      log(`smtp: sent to ${rcpt} via ${via}, attempt ${attempt}, ${Date.now() - started} ms`);
      return { messageId };
    } catch (e) {
      const err = asSmtpError(e);
      const wait = err.transient ? delays[attempt - 1] : undefined;
      log(
        `smtp: attempt ${attempt} to ${rcpt} via ${via} failed: ${err.message}${wait === undefined ? "" : `; retrying in ${wait} ms`}`,
      );
      if (wait === undefined) throw err;
      await sleep(wait);
    }
  }
}
