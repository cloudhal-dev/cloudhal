/**
 * RFC-0058 §2's admission, signed (phase A5). Two short-lived, HMAC-SHA-256 signed values, each
 * under its own key derived with HKDF-SHA-256 from the installation's session secret (Better
 * Auth's), so rotating that secret rotates both. WebCrypto only: Worker-safe.
 *
 * - **Join token** (`cloudhal/live/join/v1`): what `POST …/live/…/join` hands Studio after the
 *   access check, and the socket (or server-sent events) request carries in `?token=`. 60 s,
 *   single use (`jti`; the room or lobby remembers it), bound to the room, the actor, edit or view
 *   access and the editor schema's fingerprint.
 * - **Signed actor** (`cloudhal/live/actor/v1`): the `Cloudhal-Actor` header the admin Worker
 *   sends a `WorkspaceRoom` or `SiteLobby`, which trusts nothing else about who is calling. It
 *   names the room, so it cannot be replayed into another, and expires after a minute.
 *
 * Both are `<base64url JSON>.<base64url MAC>`; a value that is too long, malformed, expired, for
 * another room or not signed by the key reads as nothing.
 */
import { isValid, type LiveActor } from "@cloudhal/core-contracts";
import { isLiveRole, type LiveRole } from "./claim-rules.ts";
import { isOwnGrant, type LiveOwnGrant } from "./own-grant.ts";

export type LiveAccess = "edit" | "view";
export type LivePurpose = "join" | "actor";

/** A join token's claims. Times are milliseconds since the epoch. */
export interface JoinClaims {
  /** Unique per token: the room or lobby takes it once. */
  jti: string;
  /** `roomKey` or `lobbyKey`. */
  room: string;
  /** The actor the token was minted for (the session's, checked again on use). */
  actorId: string;
  access: LiveAccess;
  /** The editor schema's fingerprint the client said it runs (`EDITOR_SCHEMA_FINGERPRINT`). */
  fingerprint: string;
  exp: number;
}

/** What the signed actor header says. */
export interface SignedActor {
  actor: LiveActor;
  access: LiveAccess;
  /** `roomKey` or `lobbyKey`: the object that may read it. */
  room: string;
  /** The header's own expiry (a minute: it is read at once). */
  exp: number;
  /** A join: the token's id, which the object takes once. */
  jti?: string;
  /** The connection: chosen by the Worker on a join, named again by each fallback frame. */
  conn?: string;
  /** A join: when the connection must rejoin (RFC-0058 §2, every 15 minutes). */
  until?: number;
  /** A join: the person's role on the site (exclusive claims and takeover need editor or above). */
  role?: LiveRole;
  /** A join: the site's `live` level reached `coordination` (claims, plans, Stop, Take over). */
  coordination?: boolean;
  /** A join: the person holds `forms:write` (RFC-0053 §6), so their page patches may change a Form. */
  formsWrite?: boolean;
  /** A join: the site's `live` level reached `bodies` (phase D: live bodies through the room). */
  bodies?: boolean;
  /**
   * A join with `edit` access only because the article is the person's own (#619): the room
   * checks every write against it.
   */
  own?: LiveOwnGrant;
}

/** How long a signed actor header is good for. */
export const SIGNED_ACTOR_TTL_MS = 60_000;
/** The longest token or header read (an actor is well under 3 KiB of JSON). */
const MAX_SIGNED = 8 * 1024;
const enc = new TextEncoder();
const CONN = /^[A-Za-z0-9-]{8,64}$/;
const JTI = /^[A-Za-z0-9_-]{16,64}$/;
const ROOM = /^[a-z_:A-Za-z0-9]{8,120}$/;
const EPOCH = "1970-01-01T00:00:00.000Z";

/** A room's key: `<siteId>:<kind>:<nodeId>` (the Durable Object's name). */
export const roomKey = (ref: { siteId: string; kind: string; nodeId: string }): string =>
  `${ref.siteId}:${ref.kind}:${ref.nodeId}`;

/** A site lobby's key: never a room's (room keys start with the site id). */
export const lobbyKey = (siteId: string): string => `lobby:${siteId}`;

/** True for an actor a presence entry of the contract may show (the precompiled validator). */
export function isLiveActor(actor: unknown): actor is LiveActor {
  const at = { siteId: "site_000000", node: { kind: "site", id: "site_000000" } };
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "presenceDelta",
    seq: 0,
    upsert: [{ actor, at, activity: "viewing", since: EPOCH }],
    remove: [],
  });
}

const keys = new Map<string, Promise<CryptoKey>>();

/**
 * The HMAC key for `purpose`, derived from the session secret (cached per secret and purpose; a
 * rotated secret derives new keys). Throws for a secret shorter than 32 bytes.
 */
export function liveKey(secret: string | Uint8Array, purpose: LivePurpose): Promise<CryptoKey> {
  const raw = typeof secret === "string" ? enc.encode(secret) : secret;
  if (raw.byteLength < 32) throw new Error("the live signing secret needs at least 32 bytes");
  const id = `${purpose}\n${typeof secret === "string" ? secret : b64url(raw)}`;
  let key = keys.get(id);
  if (!key) {
    if (keys.size >= 8) keys.clear();
    key = derive(raw, purpose);
    keys.set(id, key);
  }
  return key;
}

async function derive(raw: Uint8Array, purpose: LivePurpose): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new Uint8Array(raw), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("cloudhal"),
      info: enc.encode(`cloudhal/live/${purpose}/v1`),
    },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

/** A fresh id for a join token or a connection (122 random bits). */
export const liveId = (): string => crypto.randomUUID();

export async function mintJoin(key: CryptoKey, claims: JoinClaims): Promise<string> {
  return sign(key, claims);
}

/** The token's claims when it is ours, well formed and unexpired at `now`. */
export async function readJoin(
  key: CryptoKey,
  token: string | null | undefined,
  now: number,
): Promise<JoinClaims | undefined> {
  const claims = await open(key, token);
  if (!isJoinClaims(claims) || claims.exp <= now) return undefined;
  return claims;
}

export async function signActor(key: CryptoKey, claims: SignedActor): Promise<string> {
  return sign(key, claims);
}

/** The header's claims when it is ours, unexpired at `now` and for `room`. */
export async function verifyActor(
  key: CryptoKey,
  header: string | null | undefined,
  room: string,
  now: number,
): Promise<SignedActor | undefined> {
  const claims = await open(key, header);
  if (!isSignedActor(claims) || claims.exp <= now || claims.room !== room) return undefined;
  return claims;
}

async function sign(key: CryptoKey, claims: object): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify(claims)));
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return `${payload}.${b64url(new Uint8Array(mac))}`;
}

async function open(key: CryptoKey, value: string | null | undefined): Promise<unknown> {
  if (!value || value.length > MAX_SIGNED) return undefined;
  const dot = value.indexOf(".");
  if (dot <= 0 || value.indexOf(".", dot + 1) !== -1) return undefined;
  const payload = value.slice(0, dot);
  const mac = fromB64url(value.slice(dot + 1));
  if (!mac || !isB64url(payload)) return undefined;
  const ok = await crypto.subtle.verify("HMAC", key, mac, enc.encode(payload));
  if (!ok) return undefined;
  try {
    const bytes = fromB64url(payload);
    if (!bytes) return undefined;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return undefined;
  }
}

const isAccess = (v: unknown): v is LiveAccess => v === "edit" || v === "view";
const isTime = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const isRoom = (v: unknown): v is string => typeof v === "string" && ROOM.test(v);

function isJoinClaims(v: unknown): v is JoinClaims {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.jti === "string" &&
    JTI.test(c.jti) &&
    isRoom(c.room) &&
    typeof c.actorId === "string" &&
    c.actorId.length <= 64 &&
    isAccess(c.access) &&
    typeof c.fingerprint === "string" &&
    c.fingerprint.length <= 64 &&
    isTime(c.exp)
  );
}

const isPerson = (actor: unknown): boolean =>
  typeof actor === "object" && actor !== null && (actor as { kind?: unknown }).kind === "human";

function isSignedActor(v: unknown): v is SignedActor {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  if (!isAccess(c.access) || !isRoom(c.room) || !isTime(c.exp)) return false;
  if (c.jti !== undefined && !(typeof c.jti === "string" && JTI.test(c.jti))) return false;
  if (c.conn !== undefined && !(typeof c.conn === "string" && CONN.test(c.conn))) return false;
  if (c.until !== undefined && !isTime(c.until)) return false;
  // A role is a person's only (§6): never signed for an agent.
  if (c.role !== undefined && !(isLiveRole(c.role) && isPerson(c.actor))) return false;
  if (c.coordination !== undefined && typeof c.coordination !== "boolean") return false;
  if (c.bodies !== undefined && typeof c.bodies !== "boolean") return false;
  if (c.formsWrite !== undefined && !(c.formsWrite === true && isPerson(c.actor))) return false;
  // An own grant is a person's edit join's only (#619).
  if (c.own !== undefined && !(isOwnGrant(c.own) && c.access === "edit" && isPerson(c.actor)))
    return false;
  return isLiveActor(c.actor);
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function isB64url(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ok =
      (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95;
    if (!ok) return false;
  }
  return true;
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!isB64url(text)) return undefined;
  const pad = text.length % 4 === 0 ? "" : "=".repeat(4 - (text.length % 4));
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/") + pad);
    return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return undefined;
  }
}
