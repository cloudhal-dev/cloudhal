/**
 * Pure helpers for Studio's passkeys (RFC-0060 §2, §4): what the browser can do, when the
 * session may set a password without the current one, the error codes Studio words itself, and
 * what this browser remembers about the prompt and the notice.
 */

import { errorCode } from "./api/http.ts";
import type { PasskeyView } from "./api/passkeys.ts";

/** The server's limits (packages/api `PASSKEY_LIMITS`). */
export const PASSKEY_MAX = 10;
export const PASSKEY_NAME_MAX = 64;
/** Adding and removing a passkey, and the passkey password reset, need a sign-in this recent. */
export const FRESH_SIGN_IN_MS = 15 * 60_000;
/** How far a passkey's last use may sit from the session's start and still have opened it. */
const SAME_SIGN_IN_MS = 60_000;

/** WebAuthn exists here: only then are "Add a passkey" and "Sign in with a passkey" offered. */
export function canCreatePasskeys(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/**
 * §5: the browser offers passkeys in a field's suggestions (conditional mediation). Never
 * throws; `false` where WebAuthn or the check is missing.
 */
export async function conditionalMediationAvailable(): Promise<boolean> {
  if (!canCreatePasskeys()) return false;
  const check = (
    window.PublicKeyCredential as { isConditionalMediationAvailable?: () => Promise<boolean> }
  ).isConditionalMediationAvailable;
  try {
    return typeof check === "function" && (await check.call(window.PublicKeyCredential)) === true;
  } catch {
    return false;
  }
}

export type PasskeyNameError = "required" | "tooLong";

export function validatePasskeyName(name: string): PasskeyNameError | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "required";
  if (trimmed.length > PASSKEY_NAME_MAX) return "tooLong";
  return undefined;
}

/** The host a passkey works on, when it is not the one Studio runs on now. */
export function otherHost(passkey: Pick<PasskeyView, "rpId">, hostname: string): string | null {
  return passkey.rpId && passkey.rpId !== hostname ? passkey.rpId : null;
}

/**
 * §4: the session was opened by a passkey less than 15 minutes ago, as the server judges it (a
 * passkey used within a minute of the session's start). The server decides; this only hides the
 * offer where it would be refused.
 */
export function openedByPasskeyRecently(
  passkeys: readonly Pick<PasskeyView, "lastUsedAt">[],
  sessionStart: string | undefined,
  now: number,
): boolean {
  const start = sessionStart ? Date.parse(sessionStart) : Number.NaN;
  if (Number.isNaN(start) || now - start > FRESH_SIGN_IN_MS) return false;
  return passkeys.some(
    (p) => p.lastUsedAt !== null && Math.abs(Date.parse(p.lastUsedAt) - start) <= SAME_SIGN_IN_MS,
  );
}

/** Failures Studio words itself; anything else goes through `apiErrorText`. */
export type PasskeyProblem =
  | "fresh"
  | "limit"
  | "cancelled"
  | "alreadyRegistered"
  | "passkeySignIn"
  | "weakPassword"
  | "lastWayIn";

const PROBLEMS: Record<string, PasskeyProblem> = {
  fresh_sign_in_required: "fresh",
  passkey_limit: "limit",
  passkey_sign_in_required: "passkeySignIn",
  weak_password: "weakPassword",
  last_way_in: "lastWayIn",
  // The browser's: the person closed the prompt, or it timed out (`NotAllowedError`).
  ERROR_CEREMONY_ABORTED: "cancelled",
  ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY: "cancelled",
  AUTH_CANCELLED: "cancelled",
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: "alreadyRegistered",
};

export function passkeyProblem(error: unknown): PasskeyProblem | undefined {
  const code = errorCode(error);
  return code !== undefined && Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code] : undefined;
}

const PROMPT_KEY = "cloudhal.studio.passkeyPrompt.";
const NOTICE_KEY = "cloudhal.studio.passkeyNotice";

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage off (private mode): the offer comes back next time, which is harmless.
  }
}

/**
 * "Add a passkey" is offered once (§3): during the first sign-in this browser shows it to the
 * person, until dismissed. The key holds when that sign-in began (never a session id or token), then `-` once dismissed.
 */
export function promptDue(userId: string, signIn: string): boolean {
  const seen = read(PROMPT_KEY + userId);
  return seen === null || seen === signIn;
}
export function markPromptShown(userId: string, signIn: string): void {
  if (read(PROMPT_KEY + userId) === null) write(PROMPT_KEY + userId, signIn);
}
export const dismissPrompt = (userId: string) => write(PROMPT_KEY + userId, "-");

/** The "added since your last sign-in" notice is dismissed for this sign-in only (§4), by its start. */
export const noticeDismissed = (signIn: string) => read(NOTICE_KEY) === signIn;
export const dismissNotice = (signIn: string) => write(NOTICE_KEY, signIn);
