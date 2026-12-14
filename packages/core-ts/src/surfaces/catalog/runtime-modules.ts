/**
 * RFC-0052 §4: every first-party module astro-renderer serves under `/_cloudhal/`, as data, so the
 * compat gate's `runtime` section can pin the served names without core-ts importing
 * astro-renderer. astro-renderer's `test/runtime-modules.test.ts` checks this list equals each
 * module's `*_SCRIPT.path` and `*_SCRIPT_ALIASES`, so a new name or alias is written here too.
 * `binds` lists the `data-slot` values a module selects by (rule 9): `tabs` (RFC-0052 §6, markup
 * 2), the first module that binds by slot alone, and `slider` (catalog 1.1). Data only.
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
  // RFC-0056 §4 (phase C): the read-only WebMCP tool `search_site`, loaded where `agents.webmcp`
  // is on and search answers; built from runtime-src/agent-tools.ts. Binds by no slot.
  "agent-tools": { path: "/_cloudhal/agent-tools.1.js", aliases: [] },
  ambient: { path: "/_cloudhal/ambient.1.js", aliases: [] },
  // Built from runtime-src/carousel.ts since catalog 1.1 (the current marker's data-current).
  carousel: {
    path: "/_cloudhal/carousel.4.js",
    aliases: ["/_cloudhal/carousel.1.js", "/_cloudhal/carousel.2.js", "/_cloudhal/carousel.3.js"],
  },
  chart: { path: "/_cloudhal/chart.1.js", aliases: [] },
  // chrome.3 (RFC-0055 §11): submenus close on focus-out and Escape; the bar's active item.
  chrome: {
    path: "/_cloudhal/chrome.3.js",
    aliases: ["/_cloudhal/chrome.1.js", "/_cloudhal/chrome.2.js"],
  },
  embed: { path: "/_cloudhal/embed.1.js", aliases: [] },
  motion: {
    // motion.6 (RFC-0055 §9): plays and stops ambient videos.
    path: "/_cloudhal/motion.6.js",
    aliases: [
      "/_cloudhal/motion.1.js",
      "/_cloudhal/motion.2.js",
      "/_cloudhal/motion.3.js",
      "/_cloudhal/motion.4.js",
      "/_cloudhal/motion.5.js",
    ],
  },
  overlay: { path: "/_cloudhal/overlay.2.js", aliases: ["/_cloudhal/overlay.1.js"] },
  prefs: { path: "/_cloudhal/prefs.1.js", aliases: [] },
  // search.2 (RFC-0055 §11): search-option parts, data-active, no English fallbacks.
  search: { path: "/_cloudhal/search.2.js", aliases: ["/_cloudhal/search.1.js"] },
  // Catalog 1.1: a static Slider's shown value and its aria-valuetext; built from
  // runtime-src/slider.ts.
  slider: {
    path: "/_cloudhal/slider.1.js",
    aliases: [],
    binds: ["slider-control", "slider-value"],
  },
  surface: {
    // surface.12 (RFC-0055 §10): has the table module redraw a live Table's bound rows;
    // surface.13 (RFC-0055 §11): imports the toast module where the page has the toast region;
    // surface.14 (RFC-0053 §1): linear `email`, `daysBetween` and `age`;
    // surface.15 (RFC-0053 §1): CheckboxGroup's boxes write one list;
    // surface.16 (#826): the navigate action's URL check is the renderer's `safeHref`.
    path: "/_cloudhal/surface.16.js",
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
      "/_cloudhal/surface.11.js",
      "/_cloudhal/surface.12.js",
      "/_cloudhal/surface.13.js",
      "/_cloudhal/surface.14.js",
      "/_cloudhal/surface.15.js",
    ],
  },
  // Catalog 1.2 (RFC-0055 §10): readers sort a Table by its sortable columns, and table.2 redraws
  // a live Table's rows (`redraw`, imported by surface.12); built from runtime-src/table.ts.
  table: {
    path: "/_cloudhal/table.2.js",
    aliases: ["/_cloudhal/table.1.js"],
    binds: ["table", "table-status"],
  },
  // RFC-0053 §3 (P7e): a Form's posts as JSON with a proof of work solved in a worker (itself),
  // field errors and the notes; built from runtime-src/form.ts. form.2 (RFC-0056 §2–§3): the trap
  // beside the form, the consent box's `_consent`, agent-invoked posts (`_agent`, `respondWith`).
  form: {
    path: "/_cloudhal/form.2.js",
    aliases: ["/_cloudhal/form.1.js"],
    binds: ["form-fields", "form-submit", "form-field-error"],
  },
  // RFC-0053 §1 stage C (P8d): a Form's steps one at a time, Next after the step's checks, the
  // send button on the last (the Form's `form-submit`, found from the Form, not bound by the
  // Stepper's own markup); built from runtime-src/stepper.ts.
  stepper: {
    path: "/_cloudhal/stepper.1.js",
    aliases: [],
    binds: [
      "stepper-content",
      "stepper-steps",
      "stepper-status",
      "stepper-nav",
      "stepper-back",
      "stepper-next",
    ],
  },
  // RFC-0055 §11: the kit's toast region (pause on hover and focus, close, Escape, at most three),
  // imported by surface.13; built from runtime-src/toast.ts.
  toast: {
    path: "/_cloudhal/toast.1.js",
    aliases: [],
    binds: ["toast-region", "toast", "toast-close"],
  },
  // RFC-0052 §6: Tabs in markup 2; built from runtime-src/tabs.ts.
  tabs: {
    path: "/_cloudhal/tabs.1.js",
    aliases: [],
    binds: ["tabs", "tabs-list", "tabs-panel", "tabs-tab"],
  },
});
