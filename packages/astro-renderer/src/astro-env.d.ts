declare module "*.astro" {
  const Component: (props: Record<string, unknown>) => unknown;
  export default Component;
}

declare module "virtual:cloudhal/analytics-client" {
  /** The built analytics scripts in `cloudhal dev`; `null` elsewhere. */
  const client: import("./analytics-client.ts").AnalyticsClient | null;
  export default client;
}

declare module "virtual:cloudhal/config" {
  /** No `dataDir` on the `cloudflare` target (`virtualConfig`). */
  const config: import("./integration.ts").VirtualCloudhalConfig;
  export default config;
}

declare module "virtual:cloudhal/comments-client" {
  /** The built comments module and worker in `cloudhal dev`; `null` elsewhere. */
  const client: import("./comments-client.ts").CommentsClient | null;
  export default client;
}

declare module "virtual:cloudhal/theme-hooks" {
  /**
   * RFC-0043 §1.7: loads the project's `src/theme.ts` lazily (an empty module when the project
   * has none), so a status page can ask for the theme's `statusPage` hook without evaluating
   * the theme on the normal path.
   */
  export const loadTheme: () => Promise<Record<string, unknown>>;
}

declare module "virtual:cloudhal/platform-styles" {
  /** #1009: `platform.css` for the kit's page route (empty with `platformCss: false`). */
  export {};
}

declare module "virtual:cloudhal/theme-styles" {
  /**
   * RFC-0050 §3: the project's `src/styles/global.css`, imported by `KitLayout` (an empty module,
   * with a build warning, when the project has none).
   */
}

declare module "virtual:cloudhal/theme-data" {
  /**
   * RFC-0050 §5: the theme's data files (`src/blocks.ts`, `fonts.ts`, `icons.ts`, `strings.ts`,
   * then `settings.ts`) merged into one object; a missing file adds nothing. Kit mode's endpoints
   * import only this.
   */
  const data: Readonly<Record<string, unknown>>;
  export default data;
}

declare module "virtual:cloudhal/theme" {
  /**
   * RFC-0050 §5: `src/theme.ts`'s exports (`default`, its `defineTheme`, among them), or an empty
   * object. Only kit mode's catch-all route imports it.
   */
  const theme: Readonly<Record<string, unknown>>;
  export default theme;
}
