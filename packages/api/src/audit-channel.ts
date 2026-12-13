/**
 * RFC-0058 phase A, RFC-0061 §2: the audit `channel` of a REST request. The request's `AuditLog`
 * records it on every row that names no channel itself (`withChannel`).
 *
 * - `/api/admin/*` answers the deployment token, which only the `cloudhal` CLI holds (`push`,
 *   `pull`, `deploy`): `cli`.
 * - A person's session (no key, no OAuth grant) is Studio: `studio`.
 * - Anything with a key or a token is a REST client: `rest`.
 * - No principal: `rest`, "the HTTP API, not a verified person's session" (RFC-0061 open question
 *   3): a server without auth (`cloudhal studio --no-auth`), and the public routes of one with auth
 *   (an invite accepted, a reset link used), which verify a one-time token, never a session.
 *
 * RFC-0061 §3 invariants 1–2: the channel reads the route mount and the verified principal, and
 * nothing else. No header, query, body or MCP `clientInfo` reaches these functions; their
 * signatures are the guard.
 */
import type { AuditChannel, AuditLog, Principal } from "@cloudhal/agent-runtime";

export function restChannel(path: string, principal: Principal | undefined): AuditChannel {
  if (path === "/api/admin" || path.startsWith("/api/admin/")) return "cli";
  if (!principal) return "rest";
  const session = principal.actor.kind === "human" && !principal.keyId && !principal.grantId;
  return session ? "studio" : "rest";
}

/** The request's audit log, recording its channel. */
export function requestAudit(
  audit: AuditLog | undefined,
  path: string,
  principal: Principal | undefined,
): AuditLog | undefined {
  return audit?.withChannel(restChannel(path, principal));
}
