/**
 * Accounts that sign in with passkeys only (RFC-0060 phase 5): what turning the password off needs
 * and how the person would get back in, as the server decides both (`packages/api`
 * `auth/way-back.ts`). Studio only explains; `DELETE /api/account/password` checks again.
 */
import type { PasskeyView } from "./api/passkeys.ts";
import type { InstanceInfo, Member } from "./api/team.ts";

/** Printed by the Owner's recovery without mail (`packages/cli` `commands/owner.ts`). */
export const OWNER_TRANSFER_COMMAND = "cloudhal owner transfer";

/** The passkeys that work on this Studio: made for its host (one for another opens nothing). */
export const worksHere = <P extends Pick<PasskeyView, "rpId">>(
  items: readonly P[],
  hostname: string,
): P[] => items.filter((p) => p.rpId === hostname);

/** P1: two passkeys that work here, or one that is synced. */
export function enoughPasskeys(
  items: readonly Pick<PasskeyView, "rpId" | "backedUp">[],
  hostname: string,
): boolean {
  const here = worksHere(items, hostname);
  return here.length >= 2 || here.some((p) => p.backedUp);
}

/**
 * How an account without a password gets a password again:
 * - `mail`: "Forgot password?", or an Administrator's link; `ownerMail`: only the former, because
 *   nobody can make a link for the Owner
 * - `administrator`: an Administrator's or the Owner's link, handed over (no mail)
 * - `ownerTransfer`: an Administrator is made the Owner on the server, then gives the link
 * - `none`: the Owner, without mail and without an Administrator (P5)
 */
export type WayBack = "mail" | "administrator" | "ownerMail" | "ownerTransfer" | "none";

export function wayBack(o: {
  readonly owner: boolean;
  readonly mail: boolean;
  readonly administrators: number;
}): WayBack {
  if (!o.owner) return o.mail ? "mail" : "administrator";
  if (o.mail) return "ownerMail";
  return o.administrators > 0 ? "ownerTransfer" : "none";
}

/** The server can send email (`/api/instance` `passwordReset`). */
export const sendsMail = (instance: Pick<InstanceInfo, "passwordReset"> | undefined): boolean =>
  instance?.passwordReset?.includes("email") === true;

export const administratorsIn = (members: readonly Pick<Member, "role">[]): number =>
  members.filter((m) => m.role === "administrator").length;
