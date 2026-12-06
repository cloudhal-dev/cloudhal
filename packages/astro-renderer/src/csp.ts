/**
 * The site's Content-Security-Policy (set by the Cloudflare Site Worker entry on HTML responses
 * that do not carry their own).
 *
 * Defence in depth for content written by agents: no inline or third-party scripts, no plugins,
 * no foreign framing. The only client scripts a site ships of its own are Cloudhal's first-party
 * scripts under `/_cloudhal/` (hashed, self-hosted, each switchable off): the analytics script
 * (RFC-0006) and, on pages with an open comment form, the comments module and its proof-of-work
 * worker (RFC-0007) — `worker-src` falls back to `script-src 'self'`. They load from 'self' and
 * post to 'self', as Astro islands do.
 */
export const SITE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' https: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

/**
 * WebMCP's `tools` permission (RFC-0056 §5): which origins may register tools an in-browser agent
 * can call. No visitor page registers any yet, so every HTML response says `tools=()`; previews
 * and status pages always will, and the frames a page embeds (video players) inherit it. Phase B
 * switches to `tools=(self)` on the visitor pages of a site whose `agents.webmcp` setting is on.
 * Browsers without WebMCP skip the feature with a console warning ("Unrecognized feature" or
 * "Origin trial controlled feature not enabled"), never an error.
 */
export const TOOLS_POLICY = "tools=()";

/**
 * A `Permissions-Policy` value with `tools=()` added: the policy already there (a route's or the
 * owner's) keeps its own `tools` directive if it has one, so one header is sent, never two.
 */
export function withToolsPolicy(existing: string | null | undefined): string {
  const current = (existing ?? "").trim();
  if (current === "") return TOOLS_POLICY;
  const named = current.split(",").some((d) => d.trim().toLowerCase().startsWith("tools="));
  return named ? current : `${current}, ${TOOLS_POLICY}`;
}

/** Sets `tools=()` on an HTML response's headers (see `withToolsPolicy`); others are left alone. */
export function addToolsPolicy(headers: Headers): void {
  if (!(headers.get("content-type") ?? "").includes("text/html")) return;
  headers.set("permissions-policy", withToolsPolicy(headers.get("permissions-policy")));
}

/** Cloudflare Turnstile's origin (RFC-0007 §7.6). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * The policy of a page that renders an **open** comment form on a site that opted into Turnstile
 * (RFC-0007 §7.6): Turnstile's script and frame are allowed on that page only; every other page
 * keeps `SITE_CSP` (the entry keeps a policy a route set).
 */
export function turnstileCsp(): string {
  return SITE_CSP.replace("script-src 'self'", `script-src 'self' ${TURNSTILE_ORIGIN}`).replace(
    "object-src 'none'",
    `frame-src ${TURNSTILE_ORIGIN}; object-src 'none'`,
  );
}

/**
 * Vite's `build.assetsInlineLimit` for a site build: never inline a script chunk. Astro inlines a
 * component's `<script>` under the limit (4 KB by default) into the page, where `SITE_CSP`'s
 * `script-src 'self'` blocks it on the deployed site. Other assets keep the project's own limit.
 */
export function scriptsNotInlined<C extends Uint8Array>(
  limit: number | ((file: string, content: C) => boolean | undefined) | undefined,
): (file: string, content: C) => boolean | undefined {
  return (file, content) => {
    if (/\.[cm]?js$/.test(file)) return false;
    if (typeof limit === "function") return limit(file, content);
    return limit === undefined ? undefined : content.byteLength < limit;
  };
}
