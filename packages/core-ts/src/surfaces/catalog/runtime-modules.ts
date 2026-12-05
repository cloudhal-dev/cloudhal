/**
 * RFC-0052 §4: every first-party module astro-renderer serves under `/_cloudhal/`, as data, so the
 * compat gate's `runtime` section can pin the served names without core-ts importing
 * astro-renderer. astro-renderer's `test/runtime-modules.test.ts` checks this list equals each
 * module's `*_SCRIPT.path` and `*_SCRIPT_ALIASES`, so a new name or alias is written here too.
 * `binds` lists the `data-slot` values a module selects by (rule 9): today only `tabs` (RFC-0052 §6,
 * markup 2), the first module that binds by slot alone. Data only.
 */

export interface RuntimeModuleEntry {
  /** The current name: `/_cloudhal/<module>.<n>.js`. */
  readonly path: string;
  /** Earlier names, still asked for by cached pages and served with the current code. */
  readonly aliases: readonly string[];
  /** The slots the module binds by; removing one is breaking. */
  readonly binds?: readonly string[];
}

export const RUNTIME_MODULES: Readonly<Record<string, RuntimeModuleEntry>> = Object.freeze({
  ambient: { path: "/_cloudhal/ambient.1.js", aliases: [] },
  carousel: {
    path: "/_cloudhal/carousel.3.js",
    aliases: ["/_cloudhal/carousel.1.js", "/_cloudhal/carousel.2.js"],
  },
  chart: { path: "/_cloudhal/chart.1.js", aliases: [] },
  chrome: { path: "/_cloudhal/chrome.2.js", aliases: ["/_cloudhal/chrome.1.js"] },
  embed: { path: "/_cloudhal/embed.1.js", aliases: [] },
  motion: {
    path: "/_cloudhal/motion.5.js",
    aliases: [
      "/_cloudhal/motion.1.js",
      "/_cloudhal/motion.2.js",
      "/_cloudhal/motion.3.js",
      "/_cloudhal/motion.4.js",
    ],
  },
  overlay: { path: "/_cloudhal/overlay.2.js", aliases: ["/_cloudhal/overlay.1.js"] },
  prefs: { path: "/_cloudhal/prefs.1.js", aliases: [] },
  search: { path: "/_cloudhal/search.1.js", aliases: [] },
  surface: {
    path: "/_cloudhal/surface.11.js",
    aliases: [
      "/_cloudhal/surface.1.js",
      "/_cloudhal/surface.2.js",
      "/_cloudhal/surface.3.js",
      "/_cloudhal/surface.4.js",
      "/_cloudhal/surface.5.js",
      "/_cloudhal/surface.6.js",
      "/_cloudhal/surface.7.js",
      "/_cloudhal/surface.8.js",
      "/_cloudhal/surface.9.js",
      "/_cloudhal/surface.10.js",
    ],
  },
  // RFC-0052 §6: Tabs in markup 2; built from runtime-src/tabs.ts.
  tabs: {
    path: "/_cloudhal/tabs.1.js",
    aliases: [],
    binds: ["tabs", "tabs-list", "tabs-panel", "tabs-tab"],
  },
});
