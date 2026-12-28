/**
 * `/api/members` — the deployment's staff (RFC-0005 §3, §10.1). Membership changes only through
 * these audited routes (I3); every row has `site_id = NULL` and a structured `input` (I14).
 *
 * - `GET    /` → `{items: MemberView[]}`; only with `members:manage`: `email`, `passkeys` (how many)
 *   and, for an account without a password, `passwordless: true`, with `lockedOut: true` when no
 *   passkey of theirs works here (RFC-0060 P7: send them a reset link)
 * - `PATCH  /:userId` {role} → `{member, keysNarrowed}` (`members:manage` + rank rule); the
 *   person's keys are narrowed to the new role in the same request (§5.3, `agent-key.narrow`)
 * - `DELETE /:userId` → `{userId, role, keysDisabled, invitesCanceled, requestsDenied}`: deletes the
 *   membership, revokes sessions, disables keys, cancels their invites, denies their agents'
 *   pending requests (I13)
 * - `POST   /transfer-ownership` {userId, password?} → `{from, to}` (Owner; target must be an
 *   Administrator; password re-entered, or for an Owner without one a passkey sign-in from the last
 *   15 minutes, RFC-0060 P6; one guarded batch)
 * - `POST   /:userId/password-reset` → `{url, expiresAt}`: a one-time reset link (`chrst_…`, 1 h,
 *   open question 6), same rank rule as removal
 * - `DELETE /:userId/passkeys` → `{userId, removed, resetLink?}`: `member-passkeys.ts`
 *
 * Errors: 403 `rank` (details.problem: self | owner_role | target_is_owner | role_too_high |
 * not_allowed), 404 `not_found`, 409 `conflict` (the member changed meanwhile), 409
 * `not_administrator` (transfer target), 403 `wrong_password`, 400 `bad_request`; removing or
 * demoting the only Administrator who could let an Owner without a password back in: 409
 * `owner_recovery_required` (RFC-0060 invariant 8).
 */
import {
  type AuditLog,
  describeRankProblem,
  holds,
  isRole,
  type PersonRef,
  type RankProblem,
  removalProblem,
  roleChangeProblem,
} from "@cloudhal/agent-runtime";
import type { Actor } from "@cloudhal/core-contracts";
import { type Context, Hono } from "hono";
import {
  actorIdForUser,
  type KeyNarrowing,
  type PasskeyService,
  type StaffService,
} from "../auth.ts";
import type { Env } from "../context.ts";
import { apiError, badRequest, notFound, unauthorized } from "../errors.ts";
import { param } from "../params.ts";
import type { MemberRow } from "../staff.ts";
import { hashToken, newToken, RESET_TOKEN_PREFIX, studioOrigin } from "../tokens.ts";
import { memberPasskeyRoutes } from "./member-passkeys.ts";
import { memberSiteRoutes, visibleMembers } from "./member-sites.ts";
import { transferRoutes } from "./member-transfer.ts";

export interface MemberView {
  userId: string;
  /** The actor id (`user_…`) entries, snapshots and activity use. */
  actorId: string;
  name: string;
  role: MemberRow["role"];
  joinedAt: string;
  /** Administrators and the Owner only (`members:manage`). */
  email?: string;
  /** RFC-0034 A2: the sites this member is limited to (absent: every site). */
  sites?: MemberRow["sites"];
}

/** Who decides when the server does (removal denies pending requests). */
export const MEMBERS_SYSTEM_ACTOR: Actor = {
  kind: "system",
  id: "sys_members0001",
  name: "Cloudhal",
};

/** How long an administrator-issued password reset link lasts. */
export const RESET_LINK_MINUTES = 60;

export function memberView(m: MemberRow, withEmail: boolean): MemberView {
  return {
    userId: m.userId,
    actorId: actorIdForUser(m.userId),
    name: m.name,
    role: m.role,
    joinedAt: m.joinedAt,
    ...(withEmail ? { email: m.email } : {}),
    ...(m.sites ? { sites: m.sites } : {}),
  };
}

export function rankError(problem: RankProblem) {
  return apiError(403, "rank", describeRankProblem(problem), { problem });
}

/** The signed-in person (the route guard has checked membership). */
export function me(c: Context<Env>): { person: PersonRef; actor: Actor; staff: StaffService } {
  const principal = c.get("principal");
  const staff = c.get("staff");
  if (!principal?.person || !staff) throw unauthorized();
  return { person: principal.person, actor: principal.actor, staff };
}

/** Records a deployment event (no site) with structured input. */
export async function auditEvent(
  audit: AuditLog | undefined,
  actor: Actor,
  tool: string,
  input: Record<string, unknown>,
  reason?: string,
): Promise<void> {
  await audit?.record({
    at: new Date().toISOString(),
    actor,
    tool,
    decision: "allow",
    outcome: "ok",
    input,
    ...(reason ? { reason } : {}),
  });
}

/** Why a removal or a demotion changed nothing: the Owner needs this Administrator, or a race. */
async function stayed(staff: StaffService, userId: string, mail: boolean) {
  if (await staff.store.ownerNeeds(userId, mail))
    return apiError(
      409,
      "owner_recovery_required",
      "the Owner has no password, and this is the only Administrator who could let them back in: the Owner sets a password first, or somebody else becomes an Administrator",
    );
  return apiError(409, "conflict", "the member changed meanwhile; reload and try again");
}

/** RFC-0060 P7, set only when true: no password, and nothing that signs them in here. */
function passwordlessMark(found: { readonly lockedOut: boolean } | undefined) {
  return found ? { passwordless: true, ...(found.lockedOut ? { lockedOut: true } : {}) } : {};
}

export async function auditNarrowing(
  c: Context<Env>,
  actor: Actor,
  userId: string,
  narrowed: KeyNarrowing[],
): Promise<void> {
  for (const n of narrowed)
    await auditEvent(c.get("audit"), actor, "agent-key.narrow", {
      userId,
      keyId: n.keyId,
      scopes: n.scopes,
      mode: n.mode,
      elevationEnded: n.elevationEnded,
    });
}

export function memberRoutes(options: {
  studioOrigin?: string | undefined;
  trustedOrigins: ReadonlySet<string>;
  passkeys?: PasskeyService | undefined;
}): Hono<Env> {
  return new Hono<Env>()
    .route("/", memberSiteRoutes())
    .get("/", async (c) => {
      const { person, staff } = me(c);
      const withEmail = holds(c.get("principal")?.scopes ?? [], "members:manage");
      // RFC-0060 §4: managers see how many passkeys each member holds (reset and removal).
      const counts = withEmail ? await options.passkeys?.counts() : undefined;
      // P7: and who has no password, and which of them no passkey works for here.
      const passwordless = withEmail ? await options.passkeys?.passwordless() : undefined;
      const items = visibleMembers(person, await staff.store.list()).map((m) => ({
        ...memberView(m, withEmail),
        ...(counts ? { passkeys: counts.get(m.userId) ?? 0 } : {}),
        ...passwordlessMark(passwordless?.get(m.userId)),
      }));
      return c.json({ items });
    })
    .route("/", transferRoutes(options.passkeys))
    .patch("/:userId", async (c) => {
      const { person, actor, staff } = me(c);
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as { role?: unknown };
      if (!isRole(body.role))
        throw badRequest("role must be administrator, editor, author or contributor");
      const target = await staff.store.member(param(c, "userId"));
      if (!target) throw notFound("member not found");
      const problem = roleChangeProblem(person, target, body.role);
      if (problem) throw rankError(problem);
      if (target.role === body.role)
        return c.json({ member: memberView(target, true), keysNarrowed: [] });
      const mail = Boolean(c.get("mail"));
      if (!(await staff.store.setRole(target.userId, target.role, body.role, mail)))
        throw await stayed(staff, target.userId, mail);
      // Persist the narrowing now; resolvePrincipal already narrows on the next call (§5.3).
      const narrowed = await staff.narrowKeys(target.userId, body.role);
      await auditEvent(
        c.get("audit"),
        actor,
        "member.role",
        { userId: target.userId, from: target.role, to: body.role },
        `${target.name}: ${target.role} → ${body.role}`,
      );
      await auditNarrowing(c, actor, target.userId, narrowed);
      const updated = (await staff.store.member(target.userId)) as MemberRow;
      return c.json({ member: memberView(updated, true), keysNarrowed: narrowed });
    })
    .delete("/:userId", async (c) => {
      const { person, actor, staff } = me(c);
      const target = await staff.store.member(param(c, "userId"));
      if (!target) throw notFound("member not found");
      const problem = removalProblem(person, target);
      if (problem) throw rankError(problem);
      // 1. membership (effective at once: roles are read per request), and in the same batch their
      //    OAuth connections (RFC-0044)
      const mail = Boolean(c.get("mail"));
      if (!(await staff.store.remove(target.userId, mail)))
        throw await stayed(staff, target.userId, mail);
      // 2. sessions, 3. keys, 4. their pending invites, 5. their agents' pending requests
      await staff.revokeSessions(target.userId);
      const keysDisabled = await staff.store.disableKeysOf(target.userId);
      const invitesCanceled = await staff.store.cancelInvitesBy(target.userId, person.userId);
      const agents = await staff.store.agentsOf(target.userId);
      const requestsDenied =
        (await c
          .get("approvals")
          ?.denyPending(
            [...agents, actorIdForUser(target.userId)],
            MEMBERS_SYSTEM_ACTOR,
            "member removed",
          )) ?? 0;
      const result = {
        userId: target.userId,
        role: target.role,
        keysDisabled,
        invitesCanceled,
        requestsDenied,
      };
      await auditEvent(c.get("audit"), actor, "member.remove", result, `${target.name} removed`);
      return c.json(result);
    })
    .post("/:userId/password-reset", async (c) => {
      const { person, actor, staff } = me(c);
      const target = await staff.store.member(param(c, "userId"));
      if (!target) throw notFound("member not found");
      const problem = removalProblem(person, target);
      if (problem) throw rankError(problem);
      const token = newToken(RESET_TOKEN_PREFIX);
      const expiresAt = new Date(
        c.get("now")().getTime() + RESET_LINK_MINUTES * 60_000,
      ).toISOString();
      const reset = await staff.store.createReset({
        userId: target.userId,
        createdBy: person.userId,
        expiresAt,
        tokenHash: await hashToken(token),
      });
      await auditEvent(c.get("audit"), actor, "member.password-reset", {
        resetId: reset.id,
        userId: target.userId,
        expiresAt,
      });
      const origin = studioOrigin(c, options.studioOrigin, options.trustedOrigins);
      return c.json({ url: `${origin}/reset-password#${token}`, expiresAt }, 201);
    })
    .route(
      "/",
      memberPasskeyRoutes({
        passkeys: options.passkeys,
        origin: (c) => studioOrigin(c, options.studioOrigin, options.trustedOrigins),
      }),
    );
}
