/**
 * The fresh-sign-in window (RFC-0057 Security, RFC-0060 §8, ADR-0061 decision 5, #797): actions
 * as sensitive as changing a password need a sign-in from the last 15 minutes, one window for all
 * of them. Studio renews it in place with **Confirm with passkey** (`routes/step-up.ts`).
 *
 * `freshSignInGuard` runs after `routeGuard` on `/api/*`, so agent keys and OAuth access tokens are
 * already refused on every route below but `/api/auth/change-password` (403 `forbidden`: agents
 * work through MCP). A principal with no `signedInAt` (anything but a member's session) can never
 * be fresh, so it is refused here too; servers without accounts (`cloudhal studio --no-auth`, the
 * playground) have no sign-in to ask for and are let through.
 *
 * The guarded routes (method and `ROUTE_SCOPES` pattern), with the condition when there is one:
 * - `POST /api/agent-keys` — minting a key;
 * - `PATCH /api/agent-keys/:id` — only a `mode` more autonomous than the key's own;
 * - `POST /api/agent-keys/:id/elevation` — granting an elevation;
 * - `POST /api/agent-grants/consent` — only `accept: true` (RFC-0044 consent);
 * - `PATCH /api/members/:userId`, `DELETE /api/members/:userId`,
 *   `PUT /api/members/:userId/sites` — role, removal, per-site roles;
 * - `POST /api/members/:userId/password-reset`, `POST /api/invites` — reset links and invites;
 * - `DELETE /api/members/:userId/passkeys` — an Administrator's removal of a member's passkeys;
 * - `POST /api/sites/:siteId/export-grants` — a copy of the whole site (RFC-0064);
 * - `POST /api/auth/change-password` — Better Auth's password change, for a member's session;
 * - `POST /api/sites/:siteId/approvals/:approvalId/approve` — only a pending request filed by the
 *   approver's own agent (which every elevation request is, `auto` ones included).
 *
 * Adding and removing one's own passkey (`routes/passkeys.ts`) and form destinations
 * (`routes/forms.ts`) call `assertFreshSignIn` themselves. Setting a new password without the
 * current one, turning the password off and an Owner's transfer without a password also need that
 * sign-in to have been a passkey's (`passkey-session.ts`).
 */
import { isAgentMode, isMoreAutonomous } from "@cloudhal/agent-runtime";
import { trimEndChar } from "@cloudhal/core-ts/names";
import type { Context } from "hono";
import type { Env } from "./context.ts";
import { apiError } from "./errors.ts";
import { routeFor } from "./scopes.ts";

/** How long a sign-in counts as recent (RFC-0057, RFC-0060 §8): one window for every action. */
export const FRESH_SIGN_IN_MS = 15 * 60_000;

/**
 * Refuses with 403 `fresh_sign_in_required` unless the caller's session began in the last
 * `FRESH_SIGN_IN_MS`. Servers without accounts (local Studio) have no sign-in to ask for. A
 * session that began after this server's `now` (clock skew between instances, or a test clock)
 * counts as fresh: the sign-in was no earlier than now, and the server alone sets `createdAt`.
 */
export function assertFreshSignIn(
  c: Context<Env>,
  message = "changing where reader posts go needs a recent sign-in: sign in again, then retry",
): void {
  if (!c.get("staff")) return;
  const at = c.get("principal")?.signedInAt;
  const age = at === undefined ? Number.NaN : c.get("now")().getTime() - Date.parse(at);
  if (age <= FRESH_SIGN_IN_MS) return; // NaN (no sign-in time) is never fresh
  throw apiError(403, "fresh_sign_in_required", message, {
    maxAgeMinutes: FRESH_SIGN_IN_MS / 60_000,
  });
}

type Params = Record<string, string>;

interface FreshRule {
  /** What the person reads: the action, then how to renew the window. */
  readonly action: string;
  /** When set, the window is asked only if this holds (the body or the stored state decides). */
  readonly when?: (c: Context<Env>, params: Params) => Promise<boolean>;
}

/** The JSON body, read from a clone so the handler still reads it. */
async function bodyOf(c: Context<Env>): Promise<Record<string, unknown>> {
  const body = (await c.req.raw
    .clone()
    .json()
    .catch(() => undefined)) as unknown;
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

/** A key's mode raised above its own (a lower or equal one is a safety step and stays free). */
async function raisesKeyMode(c: Context<Env>, params: Params): Promise<boolean> {
  const mode = (await bodyOf(c)).mode;
  if (!isAgentMode(mode)) return false;
  const keys = c.get("agentKeys");
  const key = keys
    ? (await keys.list({ headers: c.req.raw.headers })).find((k) => k.id === params.id)
    : undefined;
  return key !== undefined && isMoreAutonomous(mode, key.mode);
}

const accepts = async (c: Context<Env>) => (await bodyOf(c)).accept === true;

/**
 * RFC-0060 open question 2: approving a request needs the window only when one's own agent filed
 * it (a browser agent approving its own MCP agent's request is the hole RFC-0056 names). Every
 * elevation request is one, so `auto` elevations are covered. Denying never needs it.
 */
async function approvesOwnAgent(c: Context<Env>, params: Params): Promise<boolean> {
  if (params.decision !== "approve") return false;
  const request = await c.get("approvals")?.get(params.approvalId ?? "");
  if (request?.status !== "pending" || request.siteId !== params.siteId) return false;
  if (request.actor.kind !== "agent") return false;
  const me = c.get("principal")?.person?.id;
  return me !== undefined && (await c.get("ownership").personOf(request.actor)) === me;
}

const RENEW = "needs a sign-in from the last 15 minutes: confirm it's you, then retry";

/** By `<METHOD> <ROUTE_SCOPES pattern>`. */
const FRESH_ROUTES: Readonly<Record<string, FreshRule>> = {
  "POST /api/agent-keys": { action: "creating an agent key" },
  "PATCH /api/agent-keys/:id": { action: "raising a key's mode", when: raisesKeyMode },
  "POST /api/agent-keys/:id/elevation": { action: "granting an elevation" },
  "POST /api/agent-grants/consent": { action: "connecting an agent", when: accepts },
  "PATCH /api/members/:userId": { action: "changing a member's role" },
  "DELETE /api/members/:userId": { action: "removing a member" },
  "PUT /api/members/:userId/sites": { action: "changing a member's sites" },
  "POST /api/members/:userId/password-reset": { action: "making a password reset link" },
  "DELETE /api/members/:userId/passkeys": { action: "removing a member's passkeys" },
  "POST /api/invites": { action: "inviting someone" },
  "POST /api/sites/:siteId/export-grants": { action: "approving a copy of the site" },
  "POST /api/sites/:siteId/approvals/:approvalId/:decision": {
    action: "approving your own agent's request",
    when: approvesOwnAgent,
  },
};

/** Better Auth's password change (`/api/auth/*` is one public pattern in `ROUTE_SCOPES`). */
const CHANGE_PASSWORD = "/api/auth/change-password";

/** The `:name` segments of `path` under `pattern`. */
function paramsOf(pattern: string, path: string): Params {
  const p = pattern.split("/");
  const s = trimEndChar(path, "/").split("/");
  const out: Params = {};
  p.forEach((part, i) => {
    if (part.startsWith(":")) out[part.slice(1)] = s[i] ?? "";
  });
  return out;
}

/** Raw and decoded, as `fencedAuthPath` checks: whichever form Better Auth dispatches on. */
function isChangePassword(c: Context<Env>): boolean {
  if (c.req.method !== "POST") return false;
  return [new URL(c.req.url).pathname, c.req.path].some(
    (p) => trimEndChar(p, "/").toLowerCase() === CHANGE_PASSWORD,
  );
}

/** The rule a request falls under, with its path parameters. */
function ruleOf(c: Context<Env>): { rule: FreshRule; params: Params } | undefined {
  if (isChangePassword(c)) {
    // Only a member's session: Better Auth answers anyone else (no session, no password) itself.
    const principal = c.get("principal");
    if (principal?.actor.kind !== "human" || !principal.person) return undefined;
    return { rule: { action: "changing your password" }, params: {} };
  }
  const route = routeFor(c.req.method, c.req.path);
  const rule = route ? FRESH_ROUTES[`${route[0]} ${route[1]}`] : undefined;
  return rule && route ? { rule, params: paramsOf(route[1], c.req.path) } : undefined;
}

/** `/api/*` middleware, after `routeGuard`: the window on the routes above. */
export async function freshSignInGuard(c: Context<Env>, next: () => Promise<void>): Promise<void> {
  const found = c.get("staff") ? ruleOf(c) : undefined;
  if (found && (!found.rule.when || (await found.rule.when(c, found.params))))
    assertFreshSignIn(c, `${found.rule.action} ${RENEW}`);
  await next();
}
