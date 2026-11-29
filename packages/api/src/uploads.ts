/**
 * Upload ticket signatures (RFC-0004 §5.5): an HMAC-SHA-256 over the ticket's binding — id, site,
 * actor, declared size, type, SHA-256 and expiry — with the construction of preview tokens
 * (WebCrypto, base64url). The `media_uploads` row stays the authority (single use, actor-bound,
 * expiring); the signature makes a URL whose parts were changed useless. Agents' upload links
 * (RFC-0048 §2.2) are signed the same way under a key derived with their own label, so neither
 * kind of link verifies on the other's route. Worker-safe.
 */
import type { AgentUpload, UploadTicket } from "@cloudhal/core-ts";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return undefined;
  const bin = atob(`${text.replace(/-/g, "+").replace(/_/g, "/")}=`);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** A signing secret of at least 32 bytes (the preview secret, the MCP state key, or random). */
export type UploadSecret = string | Uint8Array;

/** WebCrypto's key type, named without the DOM lib (Node-only typechecks have no global `CryptoKey`). */
type HmacKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** Labels of the derived keys: Studio's tickets and agents' upload links. */
type Label = "cloudhal upload ticket v1" | "cloudhal agent upload v1";

const keys = new WeakMap<object, Map<Label, Promise<HmacKey>>>();
const stringKeys = new Map<string, Promise<HmacKey>>();

function key(secret: UploadSecret, label: Label): Promise<HmacKey> {
  const raw = typeof secret === "string" ? enc.encode(secret) : secret;
  if (raw.byteLength < 32) throw new RangeError("upload signing secret must be at least 32 bytes");
  const make = () =>
    // Domain separation: the same secret also signs preview tokens.
    crypto.subtle
      .importKey("raw", raw as Uint8Array<ArrayBuffer>, { name: "HMAC", hash: "SHA-256" }, false, [
        "sign",
      ])
      .then(async (base) => {
        const derived = new Uint8Array(await crypto.subtle.sign("HMAC", base, enc.encode(label)));
        return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, [
          "sign",
          "verify",
        ]);
      });
  if (typeof secret === "string") {
    const id = `${label}\n${secret}`;
    let k = stringKeys.get(id);
    if (!k) {
      k = make();
      stringKeys.set(id, k);
    }
    return k;
  }
  let byLabel = keys.get(secret);
  if (!byLabel) {
    byLabel = new Map();
    keys.set(secret, byLabel);
  }
  let k = byLabel.get(label);
  if (!k) {
    k = make();
    byLabel.set(label, k);
  }
  return k;
}

const TICKET: Label = "cloudhal upload ticket v1";
const AGENT: Label = "cloudhal agent upload v1";

function payload(t: UploadTicket): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    enc.encode(
      [
        t.id,
        t.siteId,
        `${t.actor.kind}:${t.actor.id}`,
        String(t.bytes),
        t.mediaType,
        t.sha256 ?? "",
        t.expiresAt,
      ].join("\n"),
    ),
  );
}

export async function signUploadTicket(secret: UploadSecret, t: UploadTicket): Promise<string> {
  return b64url(
    new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret, TICKET), payload(t))),
  );
}

/** Constant-time check of a `sig` query parameter against the stored ticket. */
export async function verifyUploadTicket(
  secret: UploadSecret,
  t: UploadTicket,
  sig: string | undefined,
): Promise<boolean> {
  const mac = sig ? fromB64url(sig) : undefined;
  if (!mac) return false;
  return crypto.subtle.verify("HMAC", await key(secret, TICKET), mac, payload(t));
}

/** RFC-0048 §2.2: every field the link binds, one per line. */
function agentPayload(u: AgentUpload): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    enc.encode(
      [
        "agent",
        u.id,
        u.siteId,
        `${u.actor.kind}:${u.actor.id}`,
        "PUT",
        String(u.bytes),
        u.mediaType,
        u.sha256,
        u.expiresAt,
      ].join("\n"),
    ),
  );
}

export async function signAgentUpload(secret: UploadSecret, u: AgentUpload): Promise<string> {
  return b64url(
    new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret, AGENT), agentPayload(u))),
  );
}

/** Constant-time check of an agent upload link's `sig` against its stored row. */
export async function verifyAgentUpload(
  secret: UploadSecret,
  u: AgentUpload,
  sig: string | undefined,
): Promise<boolean> {
  const mac = sig ? fromB64url(sig) : undefined;
  if (!mac) return false;
  return crypto.subtle.verify("HMAC", await key(secret, AGENT), mac, agentPayload(u));
}

/** The link's path (the caller puts the deployment's origin in front). */
export function agentUploadPath(u: AgentUpload, sig: string): string {
  return `/api/sites/${u.siteId}/assets/agent-uploads/${u.id}?sig=${sig}`;
}

/** A random secret for servers configured without one (single process: local tools, tests). */
export function randomUploadSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/**
 * The first configured secret of at least 32 bytes (`shared`: every instance signs alike), else a
 * random key of this process.
 */
export function uploadSecretOf(candidates: readonly (string | Uint8Array | undefined)[]): {
  secret: UploadSecret;
  shared: boolean;
} {
  const found = candidates.find(
    (s): s is string | Uint8Array =>
      s !== undefined && (typeof s === "string" ? enc.encode(s) : s).byteLength >= 32,
  );
  return found ? { secret: found, shared: true } : { secret: randomUploadSecret(), shared: false };
}
