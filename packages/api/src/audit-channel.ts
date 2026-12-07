/**
 * RFC-0058 phase A (RFC-0056's proposed column): the audit `channel` of a REST request. The
 * request's `AuditLog` records it on every row that names no channel itself (`withChannel`).
 *
 * - `/api/admin/*` answers the deployment token, which only the `cloudhal` CLI holds (`push`,
 *   `pull`, `deploy`): `cli`.
 * - A person's session (no key, no OAuth grant) is Studio: `studio`.
 * - Anything with a key or a token is a REST client: `rest`.
 * - No principal (servers without auth, scripts): unknown, so the rows keep no channel.
 */
import type { AuditChannel, AuditLog, Principal } from "@cloudhal/agent-runtime";

export function restChannel(
  path: string,
  principal: Principal | undefined,
): AuditChannel | undefined {
  if (path === "/api/admin" || path.startsWith("/api/admin/")) return "cli";
  if (!principal) return undefined;
  const session = principal.actor.kind === "human" && !principal.keyId && !principal.grantId;
  return session ? "studio" : "rest";
}

/** The request's audit log, recording its channel. */
export function requestAudit(
  audit: AuditLog | undefined,
  path: string,
  principal: Principal | undefined,
): AuditLog | undefined {
  const channel = restChannel(path, principal);
  return audit && channel ? audit.withChannel(channel) : audit;
}
