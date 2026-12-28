/**
 * Whether this session was opened by a passkey in the last 15 minutes: the one test behind
 * RFC-0060 §4's "Set a new password", §8's step-up, and phase 5's password removal (P1) and
 * ownership transfer without a password (P6).
 */
import type { Context } from "hono";
import type { PasskeyService, PasskeyView } from "./auth/passkeys.ts";
import type { Env } from "./context.ts";
import { apiError } from "./errors.ts";
import { assertFreshSignIn } from "./fresh-sign-in.ts";

/** How far a passkey's `lastUsedAt` may sit from the session's start and still have opened it. */
const SAME_SIGN_IN_MS = 60_000;

/** Whether a passkey was used within a minute of the session's start. */
export function openedByPasskey(
  items: readonly PasskeyView[],
  signedInAt: string | undefined,
): boolean {
  if (!signedInAt) return false;
  const start = Date.parse(signedInAt);
  return items.some(
    (p) => p.lastUsedAt !== null && Math.abs(Date.parse(p.lastUsedAt) - start) <= SAME_SIGN_IN_MS,
  );
}

/** Refuses with 403 `fresh_sign_in_required` or 403 `passkey_sign_in_required`. */
export async function assertPasskeySignIn(
  c: Context<Env>,
  passkeys: PasskeyService | undefined,
  userId: string,
  message: string,
): Promise<void> {
  assertFreshSignIn(c, message);
  const items = passkeys ? await passkeys.list(userId) : [];
  if (!openedByPasskey(items, c.get("principal")?.signedInAt))
    throw apiError(403, "passkey_sign_in_required", message);
}
