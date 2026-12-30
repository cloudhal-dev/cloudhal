/**
 * `@cloudhal/astro-renderer/view` (RFC-0050 §2): the platform half of a theme's catch-all route.
 * `getStaticPaths` lists the static build's paths; `loadView` answers one request with a
 * `ThemeView` to draw, or with the `Response` that answers it instead: the not-published status
 * page, the locale 301, a site redirect, the 410. Re-throwing a render error stays in the route.
 *
 *   ---
 *   import config from "virtual:cloudhal/config";
 *   import { getStaticPaths as viewPaths, loadView } from "@cloudhal/astro-renderer/view";
 *   export function getStaticPaths() { return viewPaths({ config, ARCHIVE_PAGE_SIZE }); }
 *   const view = await loadView(Astro, { config, strings, ARCHIVE_PAGE_SIZE, … });
 *   if (view instanceof Response) return view;
 *   ---
 *   <KitLayout {...view.layout}>…</KitLayout>
 *
 * The response's status (404), headers (search's `no-store`, `content-language`, the font `Link`,
 * the embed header) and cache tags are set on `Astro.response`, as the route set them. `t` is the
 * kit's words under the theme's (`types.ts`). `defineTheme` (`theme.ts`) types `src/theme.ts`'s
 * optional default export for kit mode (RFC-0050 §6). Worker-safe.
 */
import { webmcpDefault } from "@cloudhal/astro-renderer/runtime";
import { TOOLS_HEADER, turnstileCsp } from "../csp.ts";
import { formNotices, formsOn, formTools } from "../forms-view.ts";
import { kitStrings } from "../kit-words.ts";
import { type LinkLocalize, linkLocalizer } from "../locales.ts";
import { loadAssetIndex, type MediaContext, placeholderBudget } from "../media.ts";
import { siteOrigin } from "../seo.ts";
import { webmcpOn } from "../webmcp.ts";
import { loadRouteData } from "./cache.ts";
import { loadHead } from "./head.ts";
import { layoutProps } from "./layout.ts";
import { loadMenus } from "./menus.ts";
import { routePagination } from "./pagination.ts";
import { resolveRequest } from "./resolve.ts";
import { loadRouteTrail } from "./trail.ts";
import type { ThemeView, ViewAstro, ViewOptions, ViewThemeStrings } from "./types.ts";

export { fontLinkHeader } from "./head.ts";
export { getStaticPaths } from "./resolve.ts";
// RFC-0050 §6: the theme hooks (`src/theme.ts`'s optional default export).
export {
  defineTheme,
  MARKUP_VERSIONS,
  TEMPLATE_KEYS,
  type TemplateKey,
  type ThemeComponent,
  type ThemeDefinition,
  type ThemeTemplates,
} from "./theme.ts";
export type {
  StaticPath,
  StaticPathsOptions,
  SurfaceSourceMap,
  ThemeView,
  ViewAstro,
  ViewLayoutProps,
  ViewOptions,
  ViewRoute,
  ViewSearchForm,
  ViewStrings,
  ViewThemeStrings,
} from "./types.ts";

/** One request's view, or the `Response` that answers it (see the module comment). */
export async function loadView<S extends ViewThemeStrings>(
  astro: ViewAstro,
  options: ViewOptions<S>,
): Promise<ThemeView<S> | Response> {
  const resolved = await resolveRequest(astro, options);
  if (resolved instanceof Response) return resolved;
  const { source, site, locale, path, route } = resolved;
  const origin = siteOrigin(site, astro.url);
  // Internal links of a localized page stay in its locale (`src/middleware.ts`).
  const links = await linkLocalizer(source, locale, origin);
  if (links) (astro.locals as { cloudhalLinks?: LinkLocalize }).cloudhalLinks = links;
  // Media (RFC-0004): assets resolve `assetId` and `asset:<id>`; previews never use transformations.
  const base: MediaContext = {
    assets: await loadAssetIndex(source),
    locale,
    defaultLocale: site.defaultLocale,
    transform: options.config.media?.transform ?? "none",
    preview: astro.response.headers.get("x-cloudhal-mode") === "preview",
    onMiss: (id) =>
      console.warn(`cloudhal: ${path} refers to ${id}, which this version does not have`),
    // RFC-0026: icons in the site's weight, the theme's own drawings over the set's.
    icons: { weight: String(site.theme.config?.iconWeight ?? "regular"), set: options.iconSet },
    // RFC-0028: one placeholder allowance for the whole page.
    budget: placeholderBudget(),
    // RFC-0038: entry links follow the site's collection permalinks.
    permalinks: site,
    timeZone: site.timeZone,
    // RFC-0051 §4: the live site's drop log names the page.
    drop: { path },
    // RFC-0052 §6: the theme's markup version (feeds and `llms.txt` never come here: they stay on 1).
    ...(options.markup !== undefined ? { markup: options.markup } : {}),
  };
  // RFC-0050 §3: the site's overrides, then the theme's words, then the kit catalog.
  const overrides = site.theme.config?.strings;
  const t = { ...kitStrings(locale, overrides), ...options.strings(locale, overrides) };
  const menus = await loadMenus(resolved, options);
  const loaded = await loadRouteData(astro, {
    resolved,
    menus,
    media: base,
    t,
    relatedPosts: options.RELATED_POSTS,
  });
  const { paging, ...data } = loaded;
  // RFC-0055 §3: one trail for the head's BreadcrumbList, the kit's part and a Breadcrumb.
  const trail = await loadRouteTrail(source, { site, route, terms: data.terms });
  // RFC-0055 §2–§3: the page's Pagination and Breadcrumb draw from the media, like the locale;
  // RFC-0053 §2: a Form posts as a ref under the page or entry it is drawn on.
  const node = route.kind === "page" ? route.page.id : route.kind === "entry" ? route.entry.id : "";
  // RFC-0056 §3–§5: with `agents.webmcp` on, `tools=(self)`, the Forms as tools and (the layout's
  // `agentTools`) `search_site`.
  const webmcp = webmcpOn(site, { fallback: webmcpDefault(), preview: base.preview === true });
  if (webmcp) astro.response.headers.set(TOOLS_HEADER, "self");
  const forms = node
    ? await formsOn(options.config, { siteId: site.id, route, preview: base.preview === true })
    : undefined;
  const on = forms?.on ?? false;
  // #514: a route whose Forms prove with Turnstile allows its script and frame (RFC-0007 §7.6).
  if (forms?.turnstile) astro.response.headers.set("content-security-policy", turnstileCsp());
  const tools = formTools(site, { route, on, webmcp });
  const media: MediaContext = {
    ...base,
    trail,
    ...(paging ? { paging } : {}),
    ...(node
      ? {
          forms: {
            node,
            on,
            notices: formNotices(site, locale),
            ...(forms?.turnstile ? { turnstile: forms.turnstile } : {}),
            ...(tools ? { tools } : {}),
          },
        }
      : {}),
  };
  const head = await loadHead(astro, {
    resolved,
    origin,
    media,
    terms: data.terms,
    t,
    options,
    trail,
  });
  const layout = layoutProps({
    config: options.config,
    resolved,
    menus,
    origin,
    t,
    theme: options,
    webmcp,
    ...head,
  });
  return {
    route,
    menu: resolved.isMenu,
    locale,
    site,
    chrome: menus.chrome,
    menus: menus.menus,
    media,
    head: head.meta,
    layout,
    t,
    ...data,
    comments: resolved.comments,
    pagination: routePagination(route),
    trail,
  };
}
