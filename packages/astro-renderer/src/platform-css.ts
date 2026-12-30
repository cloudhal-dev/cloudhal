/**
 * RFC-0050 §4: `platform.css`, the precompiled platform rules for the markup and scripts of this
 * package (generated from `src/styles/platform/*.css` by `scripts/platform-css.ts`), reaches every
 * Astro page of a project through `injectScript("page-ssr")`: injected and prerendered routes, and
 * old copies of the starter too. Its rules sit in the nested layer `components.cloudhal`, so a
 * project's own unlayered CSS wins property by property and the file only fills in what a copy
 * lacks. Vite bundles the import like any stylesheet: a file under `/_astro/` or an inline
 * `<style>`, both allowed by `SITE_CSP`'s `style-src 'self' 'unsafe-inline'`. Status pages
 * (RFC-0043) are not Astro pages and carry their own CSS.
 *
 * Since Astro 7.5.3 only files under `src/pages/` get that script: its plugin lists the injected
 * routes before Astro has resolved them (#1009). So the kit's page route imports the stylesheet
 * itself, through `virtual:cloudhal/platform-styles`. Where both import it, it is one module.
 */

/** The `page-ssr` script that imports the stylesheet. */
export const PLATFORM_CSS_SCRIPT = 'import "@cloudhal/astro-renderer/styles/platform.css";';

export const PLATFORM_STYLES_ID = "virtual:cloudhal/platform-styles";
export const RESOLVED_PLATFORM_STYLES_ID = `\0${PLATFORM_STYLES_ID}`;

/** The body of `virtual:cloudhal/platform-styles`: empty for a project that opted out. */
export function platformStylesModule(config: { readonly platformCss?: boolean }): string {
  return config.platformCss === false ? "export {};\n" : `${PLATFORM_CSS_SCRIPT}\n`;
}

/** Injects `platform.css` unless the project opted out (`cloudhal({ platformCss: false })`). */
export function injectPlatformCss(
  config: { readonly platformCss?: boolean },
  injectScript: (stage: "page-ssr", content: string) => void,
): void {
  if (config.platformCss !== false) injectScript("page-ssr", PLATFORM_CSS_SCRIPT);
}
