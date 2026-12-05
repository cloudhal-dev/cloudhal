/**
 * RFC-0052 §7's gradual move: the modules still hand-written in `src/*-client.ts` (and
 * `chart.ts`, derived from `chartInner`), entered in `lock.json` as `legacy-source`. A module
 * leaves this list in the change that moves it to `runtime-src/<name>.ts`;
 * `scripts/runtime-modules.ts --update` then bumps its version once and keeps its old paths.
 */
import { AMBIENT_SCRIPT } from "../ambient-client.ts";
import { CAROUSEL_SCRIPT, CAROUSEL_SCRIPT_ALIASES } from "../carousel-client.ts";
import { CHART_SCRIPT } from "../chart.ts";
import { CHROME_SCRIPT, CHROME_SCRIPT_ALIASES } from "../chrome-client.ts";
import { EMBED_SCRIPT } from "../embed-client.ts";
import { MOTION_SCRIPT, MOTION_SCRIPT_ALIASES } from "../motion-client.ts";
import { OVERLAY_SCRIPT, OVERLAY_SCRIPT_ALIASES } from "../overlay-client.ts";
import { PREFS_SCRIPT } from "../prefs-client.ts";
import { SEARCH_SCRIPT } from "../search-client.ts";
import { SURFACE_SCRIPT, SURFACE_SCRIPT_ALIASES } from "../surface-client.ts";
import type { ClientModule } from "./registry.ts";

const legacy = (
  name: string,
  script: { path: string; code: string },
  aliases: readonly string[] = [],
): ClientModule => ({ name, path: script.path, aliases, code: script.code });

export const LEGACY_MODULES: readonly ClientModule[] = [
  legacy("ambient", AMBIENT_SCRIPT),
  // RFC-0027 27b: loaded by surfaces with a carousel.
  legacy("carousel", CAROUSEL_SCRIPT, CAROUSEL_SCRIPT_ALIASES),
  // RFC-0022 §3: the chart drawer, loaded by the runtime for live charts only.
  legacy("chart", CHART_SCRIPT),
  // RFC-0025 §2: loaded by pages whose header asks for it.
  legacy("chrome", CHROME_SCRIPT, CHROME_SCRIPT_ALIASES),
  // RFC-0015 §4: the click-to-load player; builds write it only when a page shows one.
  legacy("embed", EMBED_SCRIPT),
  // RFC-0024 §7: loaded by pages whose surfaces move.
  legacy("motion", MOTION_SCRIPT, MOTION_SCRIPT_ALIASES),
  // RFC-0025 §3: loaded by surfaces with an overlay.
  legacy("overlay", OVERLAY_SCRIPT, OVERLAY_SCRIPT_ALIASES),
  // RFC-0025 25d: the bars' preferences, read in <head> before the page paints.
  legacy("prefs", PREFS_SCRIPT),
  // RFC-0029 §6: the search modal (static builds have no search, so they never load it).
  legacy("search", SEARCH_SCRIPT),
  // RFC-0020 §4: the interaction runtime.
  legacy("surface", SURFACE_SCRIPT, SURFACE_SCRIPT_ALIASES),
];
