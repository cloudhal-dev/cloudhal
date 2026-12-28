/**
 * `DELETE /api/members/:userId/passkeys` (RFC-0060 §2 and P3): every passkey of a member, the
 * answer to a lost or stolen device; the same rank rule as removal, so never the Owner's.
 *
 * → `{userId, removed}`. For a member without a password the same action also makes a one-time
 * reset link, so the account is never left with no way in, and ends their sessions (all of them
 * opened before the removal, the stolen device's included):
 * `{userId, removed, resetLink: {url, expiresAt, mailed}}`. The link is shown this once, as
 * `POST /:userId/password-reset`'s is, and mailed to the member where there is a sender
 * (`mailed: false` when there is none, or it failed: hand it over). The audit row says that there
 * is a link, never what it is.
 */
import { removalProblem } from "@cloudhal/agent-runtime";
import { type Context, Hono } from "hono";
import type { PasskeyService } from "../auth.ts";
import type { Env } from "../context.ts";
import { notFound } from "../errors.ts";
import { MailError } from "../mail.ts";
import { passkeysRemovedMail } from "../mail-messages.ts";
import { param } from "../params.ts";
import { type MemberRow, newRowId } from "../staff.ts";
import { hashToken, newToken, RESET_TOKEN_PREFIX } from "../tokens.ts";
import { auditEvent, me, RESET_LINK_MINUTES, rankError } from "./members.ts";

/** Mails the link; a failure is logged by its code only, because the body carries the link. */
async function mailLink(
  c: Context<Env>,
  target: MemberRow,
  link: { url: string; expiresAt: string },
): Promise<boolean> {
  const mail = c.get("mail");
  const staff = c.get("staff");
  if (!mail || !staff) return false;
  try {
    const deployment = await staff.store.deploymentName();
    await mail.send(
      passkeysRemovedMail({ to: target.email, deployment, name: target.name, ...link }),
    );
    return true;
  } catch (e) {
    console.warn(`cloudhal: passkeys removed mail failed (${MailError.from(e).code})`);
    return false;
  }
}

export function memberPasskeyRoutes(options: {
  readonly passkeys?: PasskeyService | undefined;
  /** Studio's origin for the link (`studioOrigin`). */
  readonly origin: (c: Context<Env>) => string;
}): Hono<Env> {
  const { passkeys } = options;
  return new Hono<Env>().delete("/:userId/passkeys", async (c) => {
    const { person, actor, staff } = me(c);
    if (!passkeys) throw notFound("passkeys are not available here");
    const target = await staff.store.member(param(c, "userId"));
    if (!target) throw notFound("member not found");
    const problem = removalProblem(person, target);
    if (problem) throw rankError(problem);
    // Made before the batch, which stores its hash only for an account without a password.
    const token = newToken(RESET_TOKEN_PREFIX);
    const expiresAt = new Date(
      c.get("now")().getTime() + RESET_LINK_MINUTES * 60_000,
    ).toISOString();
    const resetId = newRowId();
    const { removed, resetLink } = await passkeys.removeAll(target.userId, {
      id: resetId,
      tokenHash: await hashToken(token),
      createdBy: person.userId,
      expiresAt,
    });
    await auditEvent(
      c.get("audit"),
      actor,
      "member.passkeys-removed",
      { userId: target.userId, removed, ...(resetLink ? { resetLink, resetId, expiresAt } : {}) },
      `${target.name}: ${removed} passkey(s) removed`,
    );
    if (!resetLink) return c.json({ userId: target.userId, removed });
    const link = { url: `${options.origin(c)}/reset-password#${token}`, expiresAt };
    const mailed = await mailLink(c, target, link);
    return c.json({ userId: target.userId, removed, resetLink: { ...link, mailed } });
  });
}
