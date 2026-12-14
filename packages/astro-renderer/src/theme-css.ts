/**
 * #826: the site's design settings (`themeVariables`' CSS: `:root{--ch-…}`, the color roles, the
 * motion tokens, `@view-transition`) as a file, `/_cloudhal/theme.<hash>.css`, so the site's
 * `style-src 'self'` needs no inline `<style>`. `KitLayout` links it where the `<style>` was; the
 * kit's route `src/routes/theme-css.ts` answers it in every target (prerendered in a static build,
 * per request on the Site Worker and in `cloudhal dev`).
 *
 * The name is the first 16 hex digits of the CSS's SHA-256, so the file is cached as immutable and
 * two sites with the same settings share it. The route recomputes the CSS from the site it
 * resolves (the published snapshot, or a preview's target behind its token, which the Site Worker
 * entry adds to the link as to other site URLs): a name that is not the current CSS's (a page
 * cached before a settings change) still gets the current CSS, never cached, so no page is left
 * without its variables.
 */

/** Every theme file's path starts with this. */
export const THEME_CSS_PREFIX = "/_cloudhal/theme.";

/** The 16-hex name of `css` (memoised: every page of a site asks for the same few). */
const names = new Map<string, Promise<string>>();

export function themeCssHash(css: string): Promise<string> {
  let name = names.get(css);
  if (!name) {
    if (names.size >= 32) names.clear();
    name = crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(css))
      .then((d) =>
        Array.from(new Uint8Array(d).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join(""),
      );
    names.set(css, name);
  }
  return name;
}

/** The file's path for `hash`. */
export function themeCssPath(hash: string): string {
  return `${THEME_CSS_PREFIX}${hash}.css`;
}

/** The `<link>` href for the settings' CSS, or `undefined` when there is none to draw. */
export async function themeCssHref(css: string): Promise<string | undefined> {
  return css ? themeCssPath(await themeCssHash(css)) : undefined;
}

const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * The route's answer: the current `css`. Asked by its own name it is immutable for browsers (the
 * edge keeps the source's caching and cache tag, so a publish purges it with the pages), unless
 * the source served a preview, whose `no-store` stays. Any other name gets the current CSS,
 * stored nowhere.
 */
export async function themeCssResponse(
  css: string,
  hash: string | undefined,
  headers: Headers,
): Promise<Response> {
  headers.set("content-type", "text/css; charset=utf-8");
  headers.set("x-content-type-options", "nosniff");
  const current = css !== "" && hash === (await themeCssHash(css));
  if (!current) {
    headers.set("cache-control", "no-store");
    headers.set("cloudflare-cdn-cache-control", "no-store");
  } else if (headers.get("x-cloudhal-mode") !== "preview") {
    headers.set("cache-control", IMMUTABLE);
  }
  return new Response(css, { headers });
}
