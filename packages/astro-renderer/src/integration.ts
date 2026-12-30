import { existsSync } from "node:fs";
import path from "node:path";
import type { AstroIntegration, AstroIntegrationLogger } from "astro";
import type { AnalyticsClient } from "./analytics-client.ts";
import type { CommentsClient } from "./comments-client.ts";
import { scriptsNotInlined } from "./csp.ts";
import { watchDataDir } from "./dev-watch.ts";
import {
  type KitOptions,
  kitBuildConfig,
  RESOLVED_THEME_DATA_ID,
  RESOLVED_THEME_ID,
  RESOLVED_THEME_STYLES_ID,
  setupKit,
  THEME_DATA_ID,
  THEME_ID,
  THEME_STYLES_ID,
  themeDataModule,
  themeModule,
  themeStylesModule,
} from "./integration/kit.ts";
import { workerSourceMaps } from "./integration/source-maps.ts";
import {
  injectPlatformCss,
  PLATFORM_STYLES_ID,
  platformStylesModule,
  RESOLVED_PLATFORM_STYLES_ID,
} from "./platform-css.ts";

/** Options for the `cloudhal()` integration; made available to pages via `virtual:cloudhal/config`. */
export interface CloudhalRendererConfig {
  /** Directory holding `data.db` and `blobs/` (absolute or relative to the Astro project root). */
  readonly dataDir: string;
  readonly siteId: string;
  /**
   * `live` reads current nodes on every request (dev); `snapshot:<id>` renders a frozen snapshot
   * (build/production). `CLOUDHAL_SOURCE` in the environment overrides this.
   */
  readonly source?: "live" | `snapshot:${string}`;
  /**
   * `node` (default): `cloudhal dev` / static `cloudhal build` from the local store.
   * `cloudflare`: the deployed Site Worker — every page renders on demand from D1/R2 so publish and
   * rollback are pointer flips (needs the `@astrojs/cloudflare` adapter; see ADR-0012).
   */
  readonly target?: "node" | "cloudflare";
  /**
   * Media (RFC-0004 §7.5): `transform: "cdn-cgi"` emits responsive `srcset`s through Cloudflare
   * image transformations on the site's own zone. Opt-in (answer 13): it needs Transformations
   * enabled on a custom domain; the default `"none"` serves originals.
   */
  readonly media?: { readonly transform?: "cdn-cgi" | "none" };
  /**
   * Site analytics (RFC-0006) on **Node** targets: `cloudhal.json`'s `analytics` block. Without it,
   * `CLOUDHAL_ANALYTICS` / `CLOUDHAL_ANALYTICS_DEFAULTS` in the environment decide, as on the
   * Cloudflare Site Worker (where the Worker vars always decide and this is ignored). `dev: true`
   * records `cloudhal dev` traffic into the local SQLite store; by default `cloudhal dev` answers the
   * beacon endpoint and records nothing. Static builds never carry analytics (no endpoint).
   */
  readonly analytics?: {
    readonly enabled?: boolean;
    readonly uniqueVisitors?: boolean;
    readonly vitalsOneIn?: number;
    readonly dev?: boolean;
  };
  /** Set by the integration: URL of the built page-view script (`/_cloudhal/p.<hash>.js`). */
  readonly analyticsScript?: string;
  /**
   * Reader comments (RFC-0007): `cloudhal.json`'s `comments` block. `available: false` removes
   * the endpoints, the module and the section for the deployment; by default they exist and each
   * site turns comments on in its settings (off until then). Static builds never have comments.
   */
  readonly comments?: { readonly available?: boolean };
  /**
   * Set by the integration when comments are available on this target: URL of the built comments
   * module (`/_cloudhal/c.<hash>.js`, loaded only on pages with an open thread).
   */
  readonly commentsScript?: string;
  /**
   * RFC-0050 §4: `false` stops injecting `@cloudhal/astro-renderer/styles/platform.css` (the
   * layered platform rules for package markup) into every page. On by default, old copies
   * included. Editing `astro.config.mjs` makes `deploy --release` refuse the project.
   */
  readonly platformCss?: boolean;
  /**
   * RFC-0050 §5: kit mode. The package injects the catch-all route and the endpoints switched on
   * in `routes` (`rss`, `llms`, `search`, `sitemap`, `robots`), and the locale middleware; the
   * project keeps only its theme (`src/theme.ts` with `templates`, the data files, theme CSS). A
   * project route with the same pattern fails the build. Without it nothing is injected.
   */
  readonly kit?: KitOptions;
}

const VIRTUAL_ID = "virtual:cloudhal/config";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
/** Dev only: the built analytics scripts, served from memory by the analytics middleware. */
const CLIENT_ID = "virtual:cloudhal/analytics-client";
const RESOLVED_CLIENT_ID = `\0${CLIENT_ID}`;
/** Dev only: the built comments module and worker, served from memory by the comments middleware. */
const COMMENTS_CLIENT_ID = "virtual:cloudhal/comments-client";
const RESOLVED_COMMENTS_CLIENT_ID = `\0${COMMENTS_CLIENT_ID}`;
/**
 * RFC-0043 §1.7: a lazy loader of the project's `src/theme.ts` for the status pages' theme hook
 * (root-relative, so Vite resolves it in dev and in the Site Worker build), or of an empty module
 * when the project has no theme module. Evaluated only when a status page is drawn.
 */
const THEME_HOOKS_ID = "virtual:cloudhal/theme-hooks";
const RESOLVED_THEME_HOOKS_ID = `\0${THEME_HOOKS_ID}`;
const THEME_MODULE = "src/theme.ts";

/**
 * The type of `virtual:cloudhal/config`: the integration's config, with `dataDir` absent on the
 * `cloudflare` target (`virtualConfig`). Theme code that reads `dataDir` must handle that.
 */
export type VirtualCloudhalConfig = Omit<CloudhalRendererConfig, "dataDir"> & {
  readonly dataDir?: string;
};

/**
 * What pages see as `virtual:cloudhal/config`. On the `cloudflare` target there is no `dataDir`:
 * the Site Worker reads D1 and R2 through its bindings (`runtime-workerd.ts` ignores the field),
 * and the resolved value is the build machine's absolute path, which a release bundle built in CI
 * would otherwise carry to every deployment (RFC-0046 §11b, #239).
 */
export function virtualConfig(
  resolved: CloudhalRendererConfig,
  cloudflare: boolean,
): VirtualCloudhalConfig {
  if (!cloudflare) return resolved;
  const { dataDir: _buildMachinePath, ...rest } = resolved;
  return rest;
}

/**
 * The virtual modules: the project config, in dev the built analytics and comments clients, the
 * theme hooks and the kit's theme modules (`integration/kit.ts`).
 */
function configPlugin(modules: {
  config: unknown;
  client: unknown;
  comments: unknown;
  platformStyles: string;
}) {
  const ids: Record<string, string> = {
    [VIRTUAL_ID]: RESOLVED_ID,
    [CLIENT_ID]: RESOLVED_CLIENT_ID,
    [COMMENTS_CLIENT_ID]: RESOLVED_COMMENTS_CLIENT_ID,
    [THEME_HOOKS_ID]: RESOLVED_THEME_HOOKS_ID,
    [THEME_STYLES_ID]: RESOLVED_THEME_STYLES_ID,
    [PLATFORM_STYLES_ID]: RESOLVED_PLATFORM_STYLES_ID,
    [THEME_DATA_ID]: RESOLVED_THEME_DATA_ID,
    [THEME_ID]: RESOLVED_THEME_ID,
  };
  const bodies: Record<string, unknown> = {
    [RESOLVED_ID]: modules.config,
    [RESOLVED_CLIENT_ID]: modules.client,
    [RESOLVED_COMMENTS_CLIENT_ID]: modules.comments,
  };
  let root = process.cwd();
  return {
    name: "cloudhal-config",
    configResolved: (config: { root: string }) => {
      root = config.root;
    },
    resolveId: (id: string) => (Object.hasOwn(ids, id) ? ids[id] : undefined),
    load(this: { warn(message: string): void }, id: string) {
      if (id === RESOLVED_THEME_STYLES_ID) {
        const styles = themeStylesModule(root);
        if (styles.warning) this.warn(styles.warning);
        return styles.code;
      }
      if (id === RESOLVED_PLATFORM_STYLES_ID) return modules.platformStyles;
      if (id === RESOLVED_THEME_DATA_ID) return themeDataModule(root);
      if (id === RESOLVED_THEME_ID) return themeModule(root);
      if (id === RESOLVED_THEME_HOOKS_ID)
        return existsSync(path.join(root, THEME_MODULE))
          ? `export const loadTheme = () => import("/${THEME_MODULE}");`
          : "export const loadTheme = () => Promise.resolve({});";
      return Object.hasOwn(bodies, id)
        ? `export default ${JSON.stringify(bodies[id])};`
        : undefined;
    },
  };
}

/**
 * What only `cloudhal dev` runs as middleware (the Site Worker's entry and builds do these jobs):
 * the analytics beacon (RFC-0006 §5.1); the click-to-load video player (RFC-0015 §4) and the
 * interaction runtime (RFC-0020 §4), which builds write as files; the Site Worker's CSP sent
 * report-only, so the console shows what a deploy would block; and the status pages' preview
 * route (RFC-0043 §1.8).
 */
const DEV_MIDDLEWARE = [
  "analytics-middleware",
  "embed-middleware",
  "csp-middleware",
  // RFC-0043 §1.8: the status pages drawn on demand at `/__cloudhal/status/<state>`.
  "status-middleware",
  // RFC-0057 §5: reader forms on SQLite (the Site Worker's entry answers them on Cloudflare).
  "forms-middleware",
].map((m) => ({
  entrypoint: `@cloudhal/astro-renderer/${m}`,
  order: "pre" as const,
}));

export function cloudhal(config: CloudhalRendererConfig): AstroIntegration {
  let resolved: CloudhalRendererConfig = config;
  let client: AnalyticsClient | undefined;
  let comments: CommentsClient | undefined;
  /** `astro dev` (`cloudhal dev`): pages render per request. */
  let devServer = false;
  return {
    name: "@cloudhal/astro-renderer",
    hooks: {
      "astro:config:setup": async ({
        updateConfig,
        addMiddleware,
        injectScript,
        injectRoute,
        config: astroConfig,
        command,
      }) => {
        devServer = command === "dev";
        injectPlatformCss(config, injectScript);
        // RFC-0050 §5: kit mode's routes and middleware; nothing without `kit`.
        setupKit(config, { ...astroConfig, dev: devServer, injectRoute, addMiddleware });
        const root = astroConfig.root.pathname;
        resolved = {
          ...config,
          dataDir: config.dataDir.startsWith("/") ? config.dataDir : `${root}${config.dataDir}`,
        };
        const cloudflare = config.target === "cloudflare";
        // `cloudhal dev` answers the media route from the local blob store (RFC-0004 §7.8); the
        // Cloudflare Site Worker answers it in its entry, before Astro.
        if (!cloudflare)
          addMiddleware({ entrypoint: "@cloudhal/astro-renderer/media-middleware", order: "pre" });
        // Analytics (RFC-0006 §5.1, §11): the Site Worker build ships the two hashed scripts as
        // static assets and its entry injects the tag; `cloudhal dev` serves them and answers the
        // beacon from a middleware. Static builds have no endpoint, so no script at all.
        if ((cloudflare && command === "build") || (!cloudflare && command === "dev")) {
          const { buildAnalyticsClient } = await import("./analytics-client.ts");
          client = await buildAnalyticsClient();
          resolved = { ...resolved, analyticsScript: client.script.path };
        }
        if (!cloudflare && command === "dev") for (const m of DEV_MIDDLEWARE) addMiddleware(m);
        // Reader comments (RFC-0007 §8.2, §15.2), on the same targets: the Site Worker build ships
        // the module and its proof-of-work worker as hashed static assets and its entry answers the
        // endpoints; `cloudhal dev` serves both and answers them from a middleware on SQLite.
        if (
          config.comments?.available !== false &&
          ((cloudflare && command === "build") || (!cloudflare && command === "dev"))
        ) {
          const { buildCommentsClient } = await import("./comments-client.ts");
          comments = await buildCommentsClient();
          resolved = { ...resolved, commentsScript: comments.module.path };
          if (!cloudflare)
            addMiddleware({
              entrypoint: "@cloudhal/astro-renderer/comments-middleware",
              order: "pre",
            });
        }
        // RFC-0042 §5: a collection's feed where the theme's routes answer 404, on every target.
        addMiddleware({
          entrypoint: "@cloudhal/astro-renderer/collection-feed-middleware",
          order: "pre",
        });
        updateConfig({
          ...kitBuildConfig(config),
          vite: {
            plugins: [
              configPlugin({
                config: virtualConfig(resolved, cloudflare),
                client: cloudflare ? null : (client ?? null),
                comments: cloudflare ? null : (comments ?? null),
                platformStyles: platformStylesModule(config),
              }),
              ...(cloudflare ? [workerSourceMaps(astroConfig.vite?.build?.sourcemap)] : []),
            ],
            // `SITE_CSP` allows no inline script, so theme `<script>`s ship as files (any size).
            build: {
              assetsInlineLimit: scriptsNotInlined(astroConfig.vite?.build?.assetsInlineLimit),
            },
            // Native module must stay external in Node SSR; workerd never loads it.
            ...(cloudflare ? {} : { ssr: { external: ["better-sqlite3"] } }),
          },
        });
      },
      /**
       * Static builds also get `_redirects` (real 301s on hosts that read it; the meta-refresh pages
       * stay as a fallback). The Cloudflare Site Worker answers redirects per request instead, so
       * they follow publishes without a rebuild.
       */
      "astro:build:done": async ({ dir, logger }) => {
        if (config.target === "cloudflare") {
          // the client directory: Workers static assets, served before the Worker runs (A6)
          if (client) {
            const { writeAnalyticsClient } = await import("./analytics-client.ts");
            await writeAnalyticsClient(client, dir);
            logger.info(`wrote ${client.script.path} and ${client.vitals.path}`);
          }
          if (comments) {
            const { writeCommentsClient } = await import("./comments-client.ts");
            await writeCommentsClient(comments, dir);
            logger.info(`wrote ${comments.module.path} and ${comments.solver.path}`);
          }
          const { writeEmbedClient, writeSurfaceClient } = await import("./static-headers.ts");
          await writeEmbedClient(dir);
          // RFC-0020 §4: pages render per request, so the runtime is always there.
          await writeSurfaceClient(dir);
          const { writeCloudhalAssetHeaders } = await import("./static-headers.ts");
          await writeCloudhalAssetHeaders(dir);
          return;
        }
        await finishStaticBuild({ dir, logger, resolved, kit: Boolean(config.kit) });
      },
      /**
       * On Cloudflare every project page is rendered per request (pointer-flip publishing). So is
       * every page under `cloudhal dev`: requests keep their query string (the search page,
       * comment pages, RFC-0019 §3) and new graph nodes need no route cache. Static builds still
       * prerender.
       */
      "astro:route:setup": ({ route }) => {
        if (
          (config.target === "cloudflare" || devServer) &&
          route.component.startsWith("src/pages/")
        )
          route.prerender = false;
      },
      /** `cloudhal dev`: new graph nodes get routes without a restart (`dev-watch.ts`). */
      "astro:server:setup": ({ server }) => watchDataDir(server, resolved.dataDir),
    },
  };
}

/**
 * A static build's extra files: `_headers` (the Site Worker's CSP and security headers; outside
 * kit mode with inline styles, #826), the player and runtime modules a page needs, `_redirects`
 * and the media; then a warning when a time gate will change what the build shows.
 */
async function finishStaticBuild(options: {
  readonly dir: URL;
  readonly logger: AstroIntegrationLogger;
  readonly resolved: CloudhalRendererConfig;
  readonly kit: boolean;
}): Promise<void> {
  const { dir, logger, resolved, kit } = options;
  // The Site Worker's CSP and security headers, for hosts that read `_headers`; the video
  // players' frames are allowed only when a page of this build shows one (RFC-0015 §4).
  const { buildShowsEmbeds, writeEmbedClient, writeStaticSecurityHeaders } = await import(
    "./static-headers.ts"
  );
  const embeds = await buildShowsEmbeds(dir);
  if (embeds) await writeEmbedClient(dir);
  const { buildShowsLiveSurfaces, writeSurfaceClient } = await import("./static-headers.ts");
  if (await buildShowsLiveSurfaces(dir)) await writeSurfaceClient(dir);
  if (await writeStaticSecurityHeaders(dir, { embeds, kit }))
    logger.info(`wrote _headers (security headers${embeds ? ", video players allowed" : ""})`);
  const { writeStaticRedirects } = await import("./static-redirects.ts");
  const count = await writeStaticRedirects(resolved, dir);
  if (count > 0) logger.info(`wrote _redirects (${count} redirects)`);
  const { writeStaticMedia } = await import("./static-media.ts");
  const media = await writeStaticMedia(resolved, dir);
  if (media > 0) logger.info(`copied ${media} media file(s) to /media`);
  // RFC-0008: a static build cannot open or close a time gate by itself.
  const { staticNextGate } = await import("./static-gates.ts");
  const next = await staticNextGate(resolved, Date.now());
  if (next !== undefined)
    logger.warn(
      `this build shows the site as of now; a time gate changes it at ${new Date(next).toISOString()} — build again then (the Cloudflare Site Worker needs no rebuild)`,
    );
}
