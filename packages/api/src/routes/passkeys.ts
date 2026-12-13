/**
 * Studio passkeys over HTTP (RFC-0060 phase 1, #794).
 *
 * `/api/account/passkeys`: the signed-in person's own passkeys. People only, never an agent
 * (invariant 5).
 * - `GET    /` → `{items: PasskeyView[], addedSinceLastSignIn: PasskeyView[]}`: the second list is
 *   §4's notice, the passkeys added after the person's previous sign-in and before this one
 * - `POST   /password` {password} → 204: §4's "Set a new password" for a person who signed in with
 *   a passkey in the last 15 minutes, without the current password (`account.password-set`)
 * - `PATCH  /:id` {name} → `PasskeyView` (`account.passkey-renamed`)
 * - `DELETE /:id` → `PasskeyView`; needs a sign-in from the last 15 minutes
 *   (`account.passkey-removed`)
 *
 * Around the plugin's own endpoints (`mountPasskeyAuth`, ahead of Better Auth's catch-all):
 * - **Registration** (`generate-register-options`, `verify-registration`) needs a sign-in from
 *   the last 15 minutes (§2, tighter than the plugin's one day). It is refused at
 *   `PASSKEY_LIMITS.perMember` passkeys (409 `passkey_limit`), and refused for a name outside
 *   1–64 characters (400).
 * - A registration that succeeds records the RP ID and writes `account.passkey-added`.
 * - **Sign-in** (`verify-authentication`) records `lastUsedAt`. The membership rule is Better
 *   Auth's `after` hook (`auth/instance.ts`).
 *
 * No audit row carries the credential ID or the public key (invariant 4).
 */
import { type Context, Hono } from "hono";
import { type PasskeyService, type PasskeyView, passkeyName } from "../auth/passkeys.ts";
import { PASSKEY_LIMITS } from "../auth.ts";
import type { Env } from "../context.ts";
import { apiError, badRequest, notFound } from "../errors.ts";
import { assertFreshSignIn } from "../fresh-sign-in.ts";
import { param } from "../params.ts";
import { auditEvent, me } from "./members.ts";

const ADD_NEEDS_FRESH =
  "adding a passkey needs a recent sign-in: sign in again, then add the passkey";
const REMOVE_NEEDS_FRESH =
  "removing a passkey needs a recent sign-in: sign in again, then remove the passkey";

/** The registration checks of §1–§2, before the plugin sees the request. */
async function checkRegistration(
  c: Context<Env>,
  passkeys: PasskeyService,
  withBody: boolean,
): Promise<void> {
  const person = c.get("principal")?.person;
  if (!person) return; // the plugin answers 401 without a session
  assertFreshSignIn(c, ADD_NEEDS_FRESH);
  if ((await passkeys.count(person.userId)) >= PASSKEY_LIMITS.perMember)
    throw apiError(
      409,
      "passkey_limit",
      `a member can have at most ${PASSKEY_LIMITS.perMember} passkeys: remove one first`,
      { max: PASSKEY_LIMITS.perMember },
    );
  if (!withBody) return;
  const body = (await c.req.raw
    .clone()
    .json()
    .catch(() => undefined)) as { name?: unknown } | undefined;
  if (body?.name !== undefined && passkeyName(body.name) === undefined)
    throw badRequest(`a passkey's name is 1 to ${PASSKEY_LIMITS.nameMax} characters`);
}

/**
 * The plugin's registration and sign-in, with Cloudhal's checks and records around them. Mount
 * before the `/api/auth/*` catch-all; only where the plugin is mounted (`settings`).
 */
export function mountPasskeyAuth(
  app: Hono<Env>,
  passkeys: PasskeyService,
  handler: (request: Request) => Promise<Response>,
): void {
  app.get("/api/auth/passkey/generate-register-options", async (c) => {
    await checkRegistration(c, passkeys, false);
    return handler(c.req.raw);
  });
  app.post("/api/auth/passkey/verify-registration", async (c) => {
    await checkRegistration(c, passkeys, true);
    const res = await handler(c.req.raw);
    const principal = c.get("principal");
    if (res.status !== 200 || !principal?.person) return res;
    const made = (await res
      .clone()
      .json()
      .catch(() => undefined)) as { id?: unknown } | undefined;
    if (typeof made?.id !== "string") return res;
    const added = await passkeys.stampCreated(principal.person.userId, made.id);
    if (added)
      await auditEvent(c.get("audit"), principal.actor, "account.passkey-added", {
        passkeyId: added.id,
        name: added.name,
        rpId: added.rpId,
      });
    return res;
  });
  app.post("/api/auth/passkey/verify-authentication", async (c) => {
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => undefined)) as { response?: { id?: unknown } } | undefined;
    const res = await handler(c.req.raw);
    const id = body?.response?.id;
    if (res.status === 200 && typeof id === "string") await passkeys.stampUsed(id);
    return res;
  });
}

const PASSKEY_SIGN_IN_NEEDED =
  "setting a new password without the current one needs a passkey sign-in from the last 15 minutes";
/** How far a passkey's `lastUsedAt` may sit from the session's start and still have opened it. */
const SAME_SIGN_IN_MS = 60_000;

/** §4: passkeys added after the previous sign-in and before this session began. */
async function addedSinceLastSignIn(
  passkeys: PasskeyService,
  userId: string,
  items: readonly PasskeyView[],
  signedInAt: string | undefined,
): Promise<PasskeyView[]> {
  if (!signedInAt) return [];
  const current = Date.parse(signedInAt);
  const earlier = (await passkeys.sessionStarts(userId))
    .map((d) => d.getTime())
    .filter((t) => t < current);
  const previous = earlier.length > 0 ? Math.max(...earlier) : Number.NEGATIVE_INFINITY;
  return items.filter((p) => {
    const at = p.createdAt === null ? Number.NaN : Date.parse(p.createdAt);
    return at > previous && at < current;
  });
}

/**
 * Whether this session was opened by a passkey: one was used within a minute of its start (§4's
 * password reset and §8's step-up, `routes/step-up.ts`).
 */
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

/** `/api/account/passkeys`: the signed-in person's own. */
export function accountPasskeyRoutes(passkeys: PasskeyService): Hono<Env> {
  return new Hono<Env>()
    .get("/", async (c) => {
      const { person } = me(c);
      const items = await passkeys.list(person.userId);
      const signedInAt = c.get("principal")?.signedInAt;
      const added = await addedSinceLastSignIn(passkeys, person.userId, items, signedInAt);
      return c.json({ items, addedSinceLastSignIn: added });
    })
    .post("/password", async (c) => {
      const { person, actor, staff } = me(c);
      const signedInAt = c.get("principal")?.signedInAt;
      assertFreshSignIn(c, PASSKEY_SIGN_IN_NEEDED);
      if (!openedByPasskey(await passkeys.list(person.userId), signedInAt))
        throw apiError(403, "passkey_sign_in_required", PASSKEY_SIGN_IN_NEEDED);
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { password?: unknown };
      const password = body.password;
      if (
        typeof password !== "string" ||
        password.length < staff.minPasswordLength ||
        password.length > staff.maxPasswordLength
      )
        throw apiError(
          400,
          "weak_password",
          `the password needs ${staff.minPasswordLength} to ${staff.maxPasswordLength} characters`,
        );
      await staff.setPassword(person.userId, password);
      await auditEvent(c.get("audit"), actor, "account.password-set", { via: "passkey" });
      return c.body(null, 204);
    })
    .patch("/:id", async (c) => {
      const { person, actor } = me(c);
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { name?: unknown };
      const name = passkeyName(body.name);
      if (name === undefined)
        throw badRequest(`a passkey's name is 1 to ${PASSKEY_LIMITS.nameMax} characters`);
      const renamed = await passkeys.rename(person.userId, param(c, "id"), name);
      if (!renamed) throw notFound("passkey not found");
      await auditEvent(c.get("audit"), actor, "account.passkey-renamed", {
        passkeyId: renamed.id,
        name,
      });
      return c.json(renamed);
    })
    .delete("/:id", async (c) => {
      const { person, actor } = me(c);
      assertFreshSignIn(c, REMOVE_NEEDS_FRESH);
      const removed = await passkeys.remove(person.userId, param(c, "id"));
      if (!removed) throw notFound("passkey not found");
      await auditEvent(c.get("audit"), actor, "account.passkey-removed", {
        passkeyId: removed.id,
        name: removed.name,
      });
      return c.json(removed);
    });
}
