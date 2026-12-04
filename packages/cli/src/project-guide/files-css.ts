/**
 * The short `global.css` that `cloudhal upgrade --files` writes (RFC-0050 §8.3, decision 2): the
 * thin starter's, with an `@import` kept for every edited platform stylesheet that stays, in the
 * cascade order the project's old `global.css` gave them. The package tokens replace an unedited
 * `features/tokens.css`; an edited one stays and comes right after them, so its values win.
 *
 * Built from parts rather than copied, so a project without `fonts.css`, `font-fallbacks.css` (a
 * starter before 0.3.8) or `site.css` (before RFC-0049) gets no import of a missing file. With all
 * of them and nothing kept, the text is the thin starter's `global.css` byte for byte (a test
 * holds it there). Pure.
 */
import { TOKENS_CSS } from "./files-layout.ts";

const HEAD = [
  "/* Scan `src/` only: automatic detection may walk up the file system (docs/design/starter-references.md §6). */",
  '@import "tailwindcss" source("..");',
];
const THEME_COMMENT = [
  "",
  "/*",
  " * The theme's CSS, in cascade order. The rules for the markup and scripts of",
  " * `@cloudhal/astro-renderer` (chrome, surfaces, blocks, motion, search, overlays …) are the",
  " * package's `platform.css`, which every page loads in the cascade layer `components.cloudhal`:",
  " * these unlayered files, and Tailwind utilities, win over it. The tokens (Tailwind's greys as",
  " * colour roles, the font pairings) are the package's too. This theme animates nothing itself. An",
  " * animation of your own is unlayered, so the reader's motion pause (a rule in that layer) cannot",
  " * stop it: put it under `@media (prefers-reduced-motion: no-preference)` and pause it yourself",
  " * with `:root[data-ch-motion-paused] .your-class { animation-play-state: paused; }`.",
  " */",
  '@import "@cloudhal/astro-renderer/styles/tokens.css";',
];
const KEPT_COMMENT =
  "/* Kept by `cloudhal upgrade --files`: edited copies of package stylesheets (they win over platform.css). */";
const SITE = [
  "",
  "/* Yours (RFC-0049): last, so it overrides everything above at equal specificity. */",
  '@import "./site.css";',
];

const FEATURE_PREFIX = '@import "./features/';

/**
 * The `src/styles/features/*.css` paths an old `global.css` imports, in its order. Only lines of
 * the exact form `@import "./features/<name>.css";` count (as every released copy writes them).
 */
export function featureImports(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith(FEATURE_PREFIX) || !line.endsWith('.css";')) continue;
    const name = line.slice(FEATURE_PREFIX.length, -2);
    if (name.length > 0 && !name.includes("/") && !name.includes('"'))
      out.push(`src/styles/features/${name}`);
  }
  return out;
}

export interface ThinGlobalCss {
  /** The project has `src/styles/fonts.css`, `font-fallbacks.css` and `site.css`. */
  readonly fonts: boolean;
  readonly fallbacks: boolean;
  readonly site: boolean;
  /** Every `features/*.css` to import, in cascade order (theme files and kept platform files). */
  readonly features: readonly string[];
}

/** The short `global.css`, LF. */
export function thinGlobalCss(o: ThinGlobalCss): string {
  const own = o.features.includes(TOKENS_CSS);
  const theme = o.features.filter((f) => f !== TOKENS_CSS);
  const line = (f: string) => `@import "./${f.slice("src/styles/".length)}";`;
  return `${[
    ...HEAD,
    ...(o.fonts ? ['@import "./fonts.css";'] : []),
    ...(o.fallbacks ? ['@import "./font-fallbacks.css";'] : []),
    ...THEME_COMMENT,
    ...(own ? [KEPT_COMMENT, line(TOKENS_CSS)] : []),
    ...theme.map(line),
    ...(o.site ? SITE : []),
  ].join("\n")}\n`;
}

/** The thin `global.css` in the line endings of `old`, the file it replaces. */
export function inLineEndingsOf(old: string, text: string): string {
  return old.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
}
