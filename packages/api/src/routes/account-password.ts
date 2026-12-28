/**
 * `DELETE /api/account/password` (RFC-0060 phase 5, P1 A, #947): a member turns their own password
 * off and signs in with passkeys only. People only, never an agent; 403 on a playground.
 *
 * No body. 204 when it is off (`account.password-removed`). It refuses, in this order:
 * - 409 `passkeys_unavailable`: this Studio has no passkeys (`CLOUDHAL_PASSKEYS=off`, no base URL)
 * - 403 `fresh_sign_in_required`, 403 `passkey_sign_in_required`: the session was not opened by a
 *   passkey in the last 15 minutes (`passkey-session.ts`)
 * - 401 `unauthorized`: the session has ended meanwhile
 * - 409 `password_not_set`: it is off already
 * - 409 `passkeys_required`: fewer than two passkeys that work here, and none of them synced
 * - 409 `owner_recovery_required`: the Owner, with neither a mail sender nor another Administrator
 *   (P5): nothing on this deployment could let them back in
 * - 409 `conflict`: what stopped it is gone again; ask once more
 *
 * The conditions are in the one statement that removes the row (`auth/way-back.ts`), so a passkey
 * or an Administrator removed at the same moment cannot slip past them. A password comes back with
 * "Set a new password" (`POST /api/account/passkeys/password`) or either reset link.
 */
import { Hono } from "hono";
import type { PasskeyService } from "../auth/passkeys.ts";
import type { PasswordStays } from "../auth/way-back.ts";
import type { Env } from "../context.ts";
import { apiError, unauthorized } from "../errors.ts";
import { assertPasskeySignIn } from "../passkey-session.ts";
import { auditEvent, me } from "./members.ts";

const NEEDS_PASSKEY =
  "turning your password off needs a passkey sign-in from the last 15 minutes: confirm with your passkey, then retry";

const WHY: Readonly<Record<Exclude<PasswordStays, "signed_out">, string>> = {
  password_not_set: "your account has no password",
  passkeys_required:
    "you need two passkeys that work here, or one that is synced, before you turn your password off",
  owner_recovery_required:
    "the Owner needs a way back first: set up email for this deployment, or make somebody an Administrator",
  conflict: "your account changed meanwhile; try again",
};

export function accountPasswordRoutes(passkeys: PasskeyService): Hono<Env> {
  return new Hono<Env>().delete("/password", async (c) => {
    const { person, actor, staff } = me(c);
    if (!passkeys.settings)
      throw apiError(409, "passkeys_unavailable", "passkeys are not available on this server");
    await assertPasskeySignIn(c, passkeys, person.userId, NEEDS_PASSKEY);
    const sessionId = await staff.liveSessionId(c.req.raw.headers);
    if (!sessionId) throw unauthorized();
    const stays = await passkeys.removePassword({
      userId: person.userId,
      sessionId,
      mail: Boolean(c.get("mail")),
    });
    if (stays === "signed_out") throw unauthorized();
    if (stays) throw apiError(409, stays, WHY[stays]);
    await auditEvent(c.get("audit"), actor, "account.password-removed", { via: "passkey" });
    return c.body(null, 204);
  });
}
