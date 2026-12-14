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
 *
 * Styles (#826): stylesheets only from 'self' — `platform.css`, the theme's bundled CSS (Astro
 * builds with `inlineStylesheets: "never"`), the site's design settings as
 * `/_cloudhal/theme.<hash>.css` (`theme-css.ts`) — and no `<style>` element; `style=` attributes
 * stay allowed (`style-src-attr`): images' aspect ratios, charts, the runtime's CSSOM writes.
 * Projects outside kit mode draw their own layout, whose older copies inline the design settings,
 * so they keep inline styles (`projectCsp`). Browsers without `style-src-attr` (Safari before
 * 15.4, Firefox before 108) read `style-src 'self'` for attributes too and drop them.
 */
export const SITE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' https: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

/** `SITE_CSP`'s style directives, and what `withInlineStyles` puts in their place. */
const STRICT_STYLES = "style-src 'self'; style-src-attr 'unsafe-inline'";
const INLINE_STYLES = "style-src 'self' 'unsafe-inline'";

/**
 * A site policy with `<style>` elements allowed again (the policy before #826): for a project
 * outside kit mode, a theme's status document (`status-hook.ts`, which carries its own CSS) and
 * `cloudhal dev`'s report-only header, where Vite serves stylesheets as `<style>`. A policy
 * without `SITE_CSP`'s style directives (an owner's own) is returned as it is.
 */
export function withInlineStyles(policy: string): string {
  return policy.replace(STRICT_STYLES, INLINE_STYLES);
}

/**
 * The policy a project's HTML gets: as given in kit mode (`cloudhal({ kit })`, whose layout is the
 * package's `KitLayout`), else with inline styles (`withInlineStyles`).
 */
export function projectCsp(policy: string, config: { readonly kit?: unknown }): string {
  return config.kit ? policy : withInlineStyles(policy);
}

/**
 * WebMCP's `tools` permission (RFC-0056 §5): which origins may register tools an in-browser agent
 * can call. Every HTML response says `tools=()`, previews and status pages always, and the frames
 * a page embeds (video players) inherit it. A published page of a site whose `agents.webmcp` is on
 * (`webmcp.ts`) says `tools=(self)`: the view marks the response with `TOOLS_HEADER`, which
 * `addToolsPolicy` turns into the policy and removes. Browsers without WebMCP skip the feature with
 * a console warning ("Unrecognized feature" or "Origin trial controlled feature not enabled"),
 * never an error.
 */
export const TOOLS_POLICY = "tools=()";
/** RFC-0056 §5: a site with `agents.webmcp` on, on its published pages only. */
export const TOOLS_SELF_POLICY = "tools=(self)";
/** The view's internal mark (`self`) for `tools=(self)`; never sent to the browser. */
export const TOOLS_HEADER = "x-cloudhal-tools";

/**
 * A `Permissions-Policy` value with `tools` added (`tools=()` unless `policy` says otherwise): the
 * policy already there (a route's or the owner's) keeps its own `tools` directive if it has one,
 * so one header is sent, never two.
 */
export function withToolsPolicy(
  existing: string | null | undefined,
  policy = TOOLS_POLICY,
): string {
  const current = (existing ?? "").trim();
  if (current === "") return policy;
  const named = current.split(",").some((d) => d.trim().toLowerCase().startsWith("tools="));
  return named ? current : `${current}, ${policy}`;
}

/**
 * Sets the `tools` policy on an HTML response's headers (see `withToolsPolicy`); others are left
 * alone. `tools=(self)` only where the view marked a published page (`TOOLS_HEADER: self` and
 * `x-cloudhal-mode: published`); a preview or a status page stays `tools=()`. The mark is removed.
 */
export function addToolsPolicy(headers: Headers): void {
  const self =
    headers.get(TOOLS_HEADER) === "self" && headers.get("x-cloudhal-mode") === "published";
  headers.delete(TOOLS_HEADER);
  if (!(headers.get("content-type") ?? "").includes("text/html")) return;
  headers.set(
    "permissions-policy",
    withToolsPolicy(headers.get("permissions-policy"), self ? TOOLS_SELF_POLICY : TOOLS_POLICY),
  );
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
