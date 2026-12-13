/**
 * RFC-0060 §8 (phase 4, #797): **Confirm with passkey**. Studio runs a passkey sign-in in place
 * (the plugin's `verify-authentication`, which always opens a new session, so `signedInAt` is
 * now), checks that the same person came back, then calls this route:
 *
 * - `POST /api/account/step-up` {replacedSessionId?} → `{signedInAt, revoked}`: needs a session
 *   opened by a passkey in the last 15 minutes (403 `fresh_sign_in_required` or
 *   `passkey_sign_in_required`, as §4's password reset judges it). It ends the session the
 *   sign-in replaced, when it is another of this person's (so step-ups don't pile up sessions),
 *   and writes `account.step-up` with `{method: "passkey"}`.
 *
 * "Sign in again" (signing out, then in on `/login`) cannot be told apart from any other sign-in,
 * so only the passkey path writes the row. People only, never an agent (invariant 5).
 */
import { Hono } from "hono";
import type { PasskeyService } from "../auth/passkeys.ts";
import type { Env } from "../context.ts";
import { apiError } from "../errors.ts";
import { assertFreshSignIn } from "../fresh-sign-in.ts";
import { auditEvent, me } from "./members.ts";
import { openedByPasskey } from "./passkeys.ts";

const NEEDS_PASSKEY =
  "confirming with a passkey needs a passkey sign-in from the last 15 minutes: confirm again";

/** A session id as Better Auth makes them; anything else is ignored, never looked up. */
function sessionIdOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : undefined;
}

/** `/api/account`: the step-up confirmation. */
export function stepUpRoutes(passkeys: PasskeyService): Hono<Env> {
  return new Hono<Env>().post("/step-up", async (c) => {
    const { person, actor, staff } = me(c);
    const signedInAt = c.get("principal")?.signedInAt;
    assertFreshSignIn(c, NEEDS_PASSKEY);
    if (!openedByPasskey(await passkeys.list(person.userId), signedInAt))
      throw apiError(403, "passkey_sign_in_required", NEEDS_PASSKEY);
    const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { replacedSessionId?: unknown };
    const replaced = sessionIdOf(body.replacedSessionId);
    const revoked = replaced ? await staff.revokeOtherSession(c.req.raw.headers, replaced) : false;
    await auditEvent(c.get("audit"), actor, "account.step-up", {
      method: "passkey",
      replacedSessionRevoked: revoked,
    });
    return c.json({ signedInAt, revoked });
  });
}
