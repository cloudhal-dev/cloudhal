/**
 * Cloudhal's carousel module (RFC-0027 27b), `@cloudhal/astro-renderer/carousel`: since catalog 1.1
 * its source is `runtime-src/carousel.ts`, built by `scripts/runtime-modules.ts` (RFC-0052 §7), and
 * served from the module registry. These names stay for importers: the current path and code, and
 * the earlier names cached pages still ask for (served with the current code).
 */
import { clientModule } from "./client-modules/registry.ts";

const carousel = clientModule("carousel");

export const CAROUSEL_SCRIPT = { path: carousel.path, code: carousel.code } as const;
/** Earlier names, still asked for by cached pages: they get the current code. */
export const CAROUSEL_SCRIPT_ALIASES: readonly string[] = carousel.aliases;
