/**
 * Whose account an invite opens (RFC-0005 §7, RFC-0060 P6, #947), for an address that already has
 * one: somebody who was a member before.
 *
 * - **With a password**, they prove it is theirs with that password, as before.
 * - **Without one** (they turned it off, and their passkeys went with the membership) the password
 *   they type becomes the account's, but only when the invite is as good as a reset link:
 *   it went to the account's own address by mail, or whoever issued it could issue reset links
 *   (`members:manage`) and still can. An Editor may invite too, and is given the link of a `link`
 *   invite: with that alone they could otherwise take over a former member's account.
 *
 * Every other case answers 403 `wrong_password`, after the same work as a wrong password, so an
 * invite does not tell who has a password until it is accepted.
 */
import { holds, roleScopes } from "@cloudhal/agent-runtime";
import type { PasskeyService, StaffService } from "../auth.ts";
import { apiError } from "../errors.ts";
import type { InviteRow } from "../staff.ts";

async function asGoodAsResetLink(staff: StaffService, invite: InviteRow): Promise<boolean> {
  if (invite.delivery === "email") return true;
  const inviter = await staff.store.member(invite.inviterId);
  return inviter !== undefined && holds(roleScopes(inviter.role), "members:manage");
}

/**
 * Checks `password` for the existing account `userId`. Returns the hash to store with the
 * membership when the account has no password; `undefined` when it has this one; throws otherwise.
 */
export async function proveAccount(
  staff: StaffService,
  passkeys: PasskeyService | undefined,
  o: { readonly invite: InviteRow; readonly userId: string; readonly password: string },
): Promise<string | undefined> {
  const { invite, userId, password } = o;
  // Both are always asked, so the answer takes as long for one kind of account as for the other.
  const trusted = await asGoodAsResetLink(staff, invite);
  const has = (await passkeys?.hasPassword(userId)) ?? true;
  if (!has && trusted) return staff.hashPassword(password);
  if (await staff.verifyPassword(userId, password)) return undefined;
  throw apiError(403, "wrong_password", "the password is not correct for this account");
}
