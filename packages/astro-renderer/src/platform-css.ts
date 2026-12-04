/**
 * RFC-0050 §4: `platform.css`, the precompiled platform rules for the markup and scripts of this
 * package (generated from `src/styles/platform/*.css` by `scripts/platform-css.ts`), reaches every
 * Astro page of a project through `injectScript("page-ssr")`: injected and prerendered routes, and
 * old copies of the starter too. Its rules sit in the nested layer `components.cloudhal`, so a
 * project's own unlayered CSS wins property by property and the file only fills in what a copy
 * lacks. Vite bundles the import like any stylesheet: a file under `/_astro/` or an inline
 * `<style>`, both allowed by `SITE_CSP`'s `style-src 'self' 'unsafe-inline'`. Status pages
 * (RFC-0043) are not Astro pages and carry their own CSS.
 */

/** The `page-ssr` script that imports the stylesheet. */
export const PLATFORM_CSS_SCRIPT = 'import "@cloudhal/astro-renderer/styles/platform.css";';

/** Injects `platform.css` unless the project opted out (`cloudhal({ platformCss: false })`). */
export function injectPlatformCss(
  config: { readonly platformCss?: boolean },
  injectScript: (stage: "page-ssr", content: string) => void,
): void {
  if (config.platformCss !== false) injectScript("page-ssr", PLATFORM_CSS_SCRIPT);
}
