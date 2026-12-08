/**
 * `cloudhal mcp` in local mode (RFC-0058 B5, #588): a running `cloudhal studio` writes a loopback
 * address and a random token to its data directory (owner-only), and `cloudhal mcp` proxies its
 * stdio client to this `/mcp` with the token in `Cloudhal-Local-Token`. The request then acts as
 * the local MCP client, the agent `cloudhal mcp` has always been (`agent_localstdio`, `local`, the
 * scopes and mode of its flags), so its writes and listens go through this process's rooms.
 *
 * The token is honoured only when the server was given one (`McpMountOptions.local`), only from a
 * loopback address (the address `serveNode` derived from the socket, never a client's header), and
 * compared in constant time. A wrong token is a 401, never a fall-through to other credentials.
 */
import { DEFAULT_AGENT_MODE, isAgentMode, isScope, type Principal } from "@cloudhal/agent-runtime";

export const LOCAL_TOKEN_HEADER = "cloudhal-local-token";
/** The client's `--mode` (ADR-0015); `edits` when absent. */
export const LOCAL_MODE_HEADER = "cloudhal-local-mode";
/** The client's `--scopes`, comma-separated; everything when absent. */
export const LOCAL_SCOPES_HEADER = "cloudhal-local-scopes";

export interface McpLocalOptions {
  /** The token of this run (random, ≥ 32 bytes of entropy); never logged. */
  readonly token: string;
}

/** The agent `cloudhal mcp` acts as (the same id over stdio and in local mode). */
export const LOCAL_AGENT = {
  kind: "agent",
  id: "agent_localstdio",
  name: "local MCP client",
} as const;

const LOOPBACK_V4 = "127.";

/** True for an address on this machine (`serveNode`'s normalised socket address). */
export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.toLowerCase();
  return a === "::1" || a.startsWith(LOOPBACK_V4) || a === "::ffff:127.0.0.1";
}

/** Equal strings in time that depends only on their lengths. */
function sameToken(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * The local client's principal; `undefined` when the request carries no local token (other
 * credentials then decide), `"refused"` when it carries one that is not honoured here.
 */
export function localPrincipal(
  headers: Headers,
  local: McpLocalOptions | undefined,
  clientAddress: string | undefined,
): Principal | "refused" | undefined {
  const token = headers.get(LOCAL_TOKEN_HEADER);
  if (token === null) return undefined;
  if (!local || local.token.length < 32 || !isLoopbackAddress(clientAddress)) return "refused";
  if (!sameToken(token, local.token)) return "refused";
  const mode = headers.get(LOCAL_MODE_HEADER)?.trim();
  const scopes = (headers.get(LOCAL_SCOPES_HEADER) ?? "*")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (!scopes.every(isScope) || (mode && !isAgentMode(mode))) return "refused";
  return {
    actor: { ...LOCAL_AGENT },
    scopes: scopes.length > 0 ? scopes : ["*"],
    mode: mode && isAgentMode(mode) ? mode : DEFAULT_AGENT_MODE,
    local: true,
  };
}
