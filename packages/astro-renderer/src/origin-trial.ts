/**
 * RFC-0056 §5's origin trial: `cloudhal.json` `agents.originTrialToken`, a Chrome origin-trial
 * token (one string, or a map from hostname to token), drawn by the kit head as
 * `<meta http-equiv="origin-trial" content="…">` on visitor pages. Tokens are exact-origin and
 * public by design, so the setting travels as the plain var `CLOUDHAL_ORIGIN_TRIAL` (the token, or
 * the map as JSON), which `cloudhal deploy` writes on the site Worker and `cloudhal dev`/`build`
 * set in their own process.
 *
 * Here: the setting's checks (`originTrialSettingProblem`, strict, for `cloudhal.json`;
 * `parseOriginTrialSetting`, lenient, for the var), the token for a request (`originTrialFor`), and
 * the token's own claims (`decodeOriginTrialToken`, which `cloudhal doctor` reads its expiry from).
 * Every check is a loop over characters or bytes, no regular expression (AGENTS.md rule 13). Pure
 * and Worker-safe.
 */

/** The var the site Worker and the Node runtime read the setting from. */
export const ORIGIN_TRIAL_VAR = "CLOUDHAL_ORIGIN_TRIAL";

/** One token for every host, or one per hostname. */
export type OriginTrialSetting = string | Readonly<Record<string, string>>;

/**
 * The longest token accepted: Chromium's own cap on an encoded token (`kMaxTokenSize`, 6 KB, from
 * its 4 KB payload limit; `third_party/blink/common/origin_trials/trial_token.cc`).
 */
export const MAX_TOKEN_LENGTH = 6144;
/** Hostnames a map may name. */
export const MAX_TOKEN_HOSTS = 50;

/** A–Z, a–z, 0–9, `+`, `/`, `=`. */
function isBase64Char(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 47 ||
    code === 61
  );
}

/** a–z, 0–9, `-`, `.`. */
function isHostChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45 || code === 46;
}

/** Why a token is refused, or undefined: a non-empty base64 string of at most 6 KB. */
function tokenProblem(value: unknown): string | undefined {
  if (typeof value !== "string") return "must be a string";
  if (value.length === 0) return "must not be empty";
  if (value.length > MAX_TOKEN_LENGTH)
    return `is ${value.length} characters; origin-trial tokens are at most ${MAX_TOKEN_LENGTH}`;
  for (let i = 0; i < value.length; i++)
    if (!isBase64Char(value.charCodeAt(i)))
      return "is not a token: Chrome's tokens are base64 (A–Z, a–z, 0–9, +, /, =)";
  return undefined;
}

/** A lower-case hostname: letters, digits, `-` and `.`, at most 253 characters, no empty label. */
export function isTokenHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return false;
  for (let i = 0; i < host.length; i++) if (!isHostChar(host.charCodeAt(i))) return false;
  return true;
}

/**
 * Why `cloudhal.json`'s `agents.originTrialToken` is refused, or undefined when it is a token or a
 * map of 1–50 lower-case hostnames to tokens. The message names the key it is about.
 */
export function originTrialSettingProblem(value: unknown): string | undefined {
  const key = "agents.originTrialToken";
  if (typeof value === "string") {
    const p = tokenProblem(value);
    return p ? `${key} ${p}` : undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return `${key} must be a token (a string) or an object from hostname to token`;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return `${key} names no hostname`;
  if (entries.length > MAX_TOKEN_HOSTS)
    return `${key} names ${entries.length} hostnames; at most ${MAX_TOKEN_HOSTS}`;
  for (const [host, token] of entries) {
    if (!isTokenHostname(host))
      return `${key}: "${host.slice(0, 80)}" is not a lower-case hostname (like "www.example.com", no scheme or port)`;
    const p = tokenProblem(token);
    if (p) return `${key}["${host}"] ${p}`;
  }
  return undefined;
}

/** The var's text for a valid setting: the token itself, or the map as JSON. */
export function originTrialVar(setting: OriginTrialSetting): string {
  return typeof setting === "string" ? setting : JSON.stringify(setting);
}

/** The last var text read and its setting: the var is constant for an isolate's life. */
let parsed: { text: string; value: OriginTrialSetting | undefined } | undefined;

/**
 * The setting from the var's text, leniently: anything that fails `originTrialSettingProblem` is
 * no setting (the CLI refused it already; a hand-set var that is wrong draws nothing).
 */
export function parseOriginTrialSetting(text: string | undefined): OriginTrialSetting | undefined {
  if (!text) return undefined;
  if (parsed?.text === text) return parsed.value;
  const value = readSetting(text);
  parsed = { text, value };
  return value;
}

function readSetting(text: string): OriginTrialSetting | undefined {
  let value: unknown = text;
  if (text.startsWith("{")) {
    try {
      value = JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  return originTrialSettingProblem(value) === undefined ? (value as OriginTrialSetting) : undefined;
}

/**
 * The token a page shows: the one token, or the map's for the request's hostname, else for the
 * site's primary hostname (a static build renders on `localhost`); else none.
 */
export function originTrialFor(
  setting: OriginTrialSetting | undefined,
  hosts: { readonly request: string; readonly primary?: string | undefined },
): string | undefined {
  if (setting === undefined || typeof setting === "string") return setting;
  const own = (h: string | undefined) =>
    h !== undefined && Object.hasOwn(setting, h) ? setting[h] : undefined;
  return own(hosts.request.toLowerCase()) ?? own(hosts.primary?.toLowerCase());
}

/** What a token says about itself. */
export interface OriginTrialClaims {
  /** The exact origin it is for, `https://example.com`. */
  readonly origin: string;
  /** The trial's feature name. */
  readonly feature: string;
  /** When it stops working, in seconds since the Unix epoch. */
  readonly expiry: number;
  readonly isSubdomain: boolean;
  readonly isThirdParty: boolean;
}

const SIGNATURE_SIZE = 64;
const PAYLOAD_OFFSET = 1 + SIGNATURE_SIZE + 4;
const MAX_PAYLOAD = 4096;

function base64Bytes(token: string): Uint8Array | undefined {
  try {
    const raw = atob(token);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

/**
 * A token's claims, or undefined when it cannot be read. No network and no signature check: only
 * Chrome holds the trial's public key. The wire format, as Chromium's
 * `third_party/blink/common/origin_trials/trial_token.cc` (`TrialToken::Extract` and `Parse`)
 * reads it after base64:
 *
 * | offset | size | field                                                   |
 * |--------|------|---------------------------------------------------------|
 * | 0      | 1    | version: 2 or 3 (`kVersion2`, `kVersion3`)              |
 * | 1      | 64   | Ed25519 signature (`kSignatureSize`)                    |
 * | 65     | 4    | payload length, big-endian (`kPayloadLengthSize`)       |
 * | 69     | n    | payload: JSON, at most 4 KB (`kMaxPayloadSize`)         |
 *
 * The payload's `origin` and `feature` are strings and `expiry` a positive integer, seconds since
 * the Unix epoch (`base::Time::FromSecondsSinceUnixEpoch`); `isSubdomain` and (version 3)
 * `isThirdParty` are optional booleans. Source (checked 2026-12-07):
 * https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/common/origin_trials/trial_token.cc
 */
export function decodeOriginTrialToken(token: string): OriginTrialClaims | undefined {
  if (tokenProblem(token) !== undefined) return undefined;
  const bytes = base64Bytes(token);
  if (!bytes || bytes.length < PAYLOAD_OFFSET) return undefined;
  const version = bytes[0];
  if (version !== 2 && version !== 3) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint32(1 + SIGNATURE_SIZE, false);
  if (length > MAX_PAYLOAD || length !== bytes.length - PAYLOAD_OFFSET) return undefined;
  let payload: unknown;
  try {
    payload = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
        bytes.slice(PAYLOAD_OFFSET),
      ),
    );
  } catch {
    return undefined;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const p = payload as Record<string, unknown>;
  const expiry = p.expiry;
  if (typeof p.origin !== "string" || typeof p.feature !== "string") return undefined;
  if (typeof expiry !== "number" || !Number.isSafeInteger(expiry) || expiry <= 0) return undefined;
  return {
    origin: p.origin,
    feature: p.feature,
    expiry,
    isSubdomain: p.isSubdomain === true,
    isThirdParty: p.isThirdParty === true,
  };
}
