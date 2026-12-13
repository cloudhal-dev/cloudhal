/**
 * Studio's security headers, the one definition the admin Worker (`withStudioHeaders`) and
 * `cloudhal studio` (`serveSpa`) both send on every answer that is not the API's (#813), and that
 * `apps/studio/public/_headers` repeats for static hosts (the admin Worker's test compares them).
 *
 * RFC-0060 §8 and RFC-0056 §5: Studio registers no WebMCP tools, so its pages send
 * `Permissions-Policy: tools=()` and an in-browser agent can call none on Studio's origin.
 */

/** Studio's `tools` directive: no origin may register WebMCP tools in Studio. */
export const STUDIO_TOOLS_POLICY = "tools=()";

/**
 * A `Permissions-Policy` value with Studio's `tools=()` added to the one already there (a host's
 * `_headers`, a proxy's): other directives stay, and a `tools` directive already present is
 * replaced, so one header is sent with Studio's answer.
 */
export function withStudioToolsPolicy(existing: string | null | undefined): string {
  const others = (existing ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter((d) => d !== "" && !d.toLowerCase().startsWith("tools="));
  return [...others, STUDIO_TOOLS_POLICY].join(", ");
}

/**
 * What Studio's pages and assets carry: Studio is the most privileged origin of a deployment
 * (sessions, approvals, members), so it is never framed, loads no plugins and keeps its `<base>`.
 * `permissions-policy` is merged into one already present (`withStudioToolsPolicy`), and
 * `strict-transport-security` is sent only over https (`setStudioHeaders`).
 */
export const STUDIO_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000",
  "permissions-policy": STUDIO_TOOLS_POLICY,
};

/**
 * Sets `STUDIO_SECURITY_HEADERS` on `headers`, keeping the other directives of a
 * `Permissions-Policy` already there. `https` says whether the request came over https (on Node,
 * the request URL, which names the forwarded scheme only behind a trusted proxy); HSTS is not sent
 * over plain http, where browsers ignore it.
 */
export function setStudioHeaders(headers: Headers, options: { https: boolean }): void {
  const policy = withStudioToolsPolicy(headers.get("permissions-policy"));
  for (const [name, value] of Object.entries(STUDIO_SECURITY_HEADERS)) {
    if (name === "strict-transport-security" && !options.https) continue;
    headers.set(name, value);
  }
  headers.set("permissions-policy", policy);
}
