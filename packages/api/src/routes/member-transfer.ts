/**
 * `POST /api/members/transfer-ownership` (RFC-0005 §3): the Owner proves themself with their
 * password, or, when the account has none, with a passkey sign-in from the last 15 minutes
 * (RFC-0060 P6). See `members.ts` for the shapes.
 */
import { Hono } from "hono";
import type { PasskeyService } from "../auth.ts";
import type { Env } from "../context.ts";
import { apiError, badRequest, notFound } from "../errors.ts";
import { assertPasskeySignIn } from "../passkey-session.ts";
import { auditEvent, auditNarrowing, me, rankError } from "./members.ts";

const TRANSFER_NEEDS_PASSKEY =
  "transferring ownership needs a passkey sign-in from the last 15 minutes: confirm with your passkey, then retry";

export function transferRoutes(passkeys: PasskeyService | undefined): Hono<Env> {
  return new Hono<Env>().post("/transfer-ownership", async (c) => {
    const { person, actor, staff } = me(c);
    const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
      userId?: unknown;
      password?: unknown;
    };
    if (typeof body.userId !== "string" || !body.userId) throw badRequest("userId is required");
    // RFC-0060 P6: an Owner without a password proves themself with their passkey instead.
    const byPasskey = (await passkeys?.hasPassword(person.userId)) === false;
    if (!byPasskey && (typeof body.password !== "string" || !body.password))
      throw badRequest("password is required");
    const target = await staff.store.member(body.userId);
    if (!target) throw notFound("member not found");
    if (target.userId === person.userId) throw rankError("self");
    if (target.role !== "administrator")
      throw apiError(
        409,
        "not_administrator",
        "ownership goes to an Administrator; make them one first",
      );
    if (byPasskey) await assertPasskeySignIn(c, passkeys, person.userId, TRANSFER_NEEDS_PASSKEY);
    else if (!(await staff.verifyPassword(person.userId, body.password as string)))
      throw apiError(403, "wrong_password", "the password is not correct");
    if (!(await staff.store.transfer(person.userId, target.userId)))
      throw apiError(409, "conflict", "the members changed meanwhile; reload and try again");
    // The former Owner is an Administrator now: their keys narrow like any demotion.
    await auditNarrowing(
      c,
      actor,
      person.userId,
      await staff.narrowKeys(person.userId, "administrator"),
    );
    await auditEvent(
      c.get("audit"),
      actor,
      "member.transfer-ownership",
      { from: person.userId, to: target.userId, ...(byPasskey ? { via: "passkey" } : {}) },
      `${person.name ?? person.userId} → ${target.name}`,
    );
    return c.json({ from: person.userId, to: target.userId });
  });
}
