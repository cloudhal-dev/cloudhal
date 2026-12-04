/**
 * The compile behind `scripts/platform-css.ts` (RFC-0050 §4). Tailwind 4.3's compiler
 * (`@tailwindcss/node`, the one `@tailwindcss/vite` runs in every site) builds the platform
 * sources against `tailwindcss/theme` imported `theme(reference inline)` plus the package-owned
 * remap (`remap.css`: Tailwind's greys and white → `--ch-color-*` roles, the fluid type steps,
 * radius and density), with `source(none)` and no candidates: no preflight, no utilities, no
 * theme variables, only the rules with their `@apply`s resolved. Lightning CSS (Tailwind's own
 * `optimize`, same targets as a site build) flattens the nesting of the layered rules. The parts
 * are then laid out in the order the RFC fixes:
 *
 *   @layer properties;
 *   @layer theme, base, components, utilities;
 *   @property --tw-* { … }                  (Tailwind's registrations, top level)
 *   @layer properties { @supports … }       (Tailwind's fallback for browsers without @property)
 *   @layer components { @layer cloudhal { … } }
 */
import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type CssNode, dropImportant, parseCss } from "./css-tree.ts";
import { rewriteThemeVars, themeVariableNames } from "./theme-vars.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SOURCE_DIR = path.join(ROOT, "packages/astro-renderer/src/styles/platform");
export const OUT = path.join(ROOT, "packages/astro-renderer/src/styles/platform.css");

/** The package-owned theme remap: it configures the compile and emits nothing. */
export const REMAP = "remap.css";

/**
 * The platform sources in cascade order: the starter's `global.css` order, with the package-markup
 * rules of the theme files (`theme-*.css`) where their file stands. Inside the `cloudhal` layer,
 * later rules still win at equal specificity, as they do in the starter.
 */
export const ORDER = [
  "theme-prose.css",
  "blocks.css",
  "theme-article.css",
  "comments.css",
  "surfaces.css",
  "surface-media.css",
  "live-surfaces.css",
  "motion.css",
  "motion-scroll.css",
  "motion-effects.css",
  "ambient.css",
  "theme-search.css",
  "search-dialog.css",
  "chrome.css",
  "chrome-menus.css",
  "overlays.css",
  "icons.css",
  "carousel.css",
  "languages.css",
] as const;

interface Tailwind {
  compile(
    css: string,
    options: { base: string; onDependency: (p: string) => void; customCssResolver?: Resolver },
  ): Promise<{ build(candidates: string[]): string }>;
  optimize(css: string, options: { minify: boolean }): { code: string };
}
type Resolver = (id: string, base: string) => Promise<string | false | undefined>;

/**
 * The Tailwind the starter builds with: `tailwindcss` is the starter's own dependency, and
 * `@tailwindcss/node` the compiler its `@tailwindcss/vite` runs (no copy of our own to drift).
 */
export async function loadTailwind(): Promise<{ tw: Tailwind; themePath: string }> {
  const starter = createRequire(path.join(ROOT, "starters/blog/package.json"));
  const vite = realpathSync(starter.resolve("@tailwindcss/vite"));
  const tw = (await import(createRequire(vite).resolve("@tailwindcss/node"))) as Tailwind;
  return { tw, themePath: realpathSync(starter.resolve("tailwindcss/theme.css")) };
}

/** `@theme inline { … }` → `@theme inline reference { … }`: the remap configures, never emits. */
function asReference(remap: string): string {
  const at = remap.indexOf("@theme inline {");
  if (at < 0) throw new Error(`${REMAP} must hold one "@theme inline { … }" block`);
  return `${remap.slice(0, at)}@theme inline reference {${remap.slice(at + "@theme inline {".length)}`;
}

/** The compile input: the order statements, the theme, then every source in the nested layer. */
export function platformInput(remap: string, sources: readonly string[]): string {
  return [
    "@layer properties;",
    "@layer theme, base, components, utilities;",
    '@import "tailwindcss/theme" theme(reference inline) source(none);',
    asReference(remap),
    "@layer components {",
    "@layer cloudhal {",
    ...sources,
    "}",
    "}",
    "",
  ].join("\n");
}

/** Tailwind's output, its top-level parts sorted into the layout above. */
interface Parts {
  properties: string[];
  fallback?: string;
  layered: string;
}

function sortParts(css: string, nodes: readonly CssNode[]): Parts {
  const parts: Parts = { properties: [], layered: "" };
  for (const node of nodes) {
    const text = css.slice(node.start, node.end);
    if (node.prelude.startsWith("@property --tw-")) parts.properties.push(text);
    else if (node.prelude === "@layer properties" && node.children) parts.fallback = text;
    else if (node.prelude === "@layer components" && node.children) parts.layered = text;
    else if (!node.children && node.prelude.startsWith("@layer "))
      continue; // the statements
    else throw new Error(`unexpected top-level CSS in the platform compile: ${node.prelude}`);
  }
  if (!parts.layered) throw new Error("the platform compile emitted no @layer components block");
  return parts;
}

/** Text without its terminal colour codes (`ESC [ … m`). */
function plain(text: string): string {
  let out = "";
  let last = 0;
  let at = text.indexOf("\u001b[");
  while (at >= 0) {
    const m = text.indexOf("m", at);
    if (m < 0) break;
    out += text.slice(last, at);
    last = m + 1;
    at = text.indexOf("\u001b[", last);
  }
  return (out + text.slice(last)).trim();
}

/**
 * Lightning CSS's `optimize`, its warnings cut to their messages (a site build prints the same
 * ones, e.g. for `:target-current`, which it does not know yet and keeps as written).
 */
function quietOptimize(tw: Tailwind, css: string): string {
  const warn = console.warn;
  const messages: string[] = [];
  console.warn = (...args: unknown[]) => {
    for (const line of args.map(String).join(" ").split("\n"))
      if (line.includes("^--")) messages.push(plain(line.slice(line.indexOf("^--") + 3)));
  };
  try {
    return tw.optimize(css, { minify: false }).code;
  } finally {
    console.warn = warn;
    for (const m of new Set(messages)) console.warn(`platform.css: Lightning CSS: ${m}`);
  }
}

const HEADER = [
  "/*",
  " * Generated by scripts/platform-css.ts from src/styles/platform/*.css (RFC-0050 §4): do not edit.",
  " * Platform rules for the markup and scripts of @cloudhal/astro-renderer, in the nested layer",
  " * `components.cloudhal`: unlayered theme and project CSS and Tailwind utilities always win.",
  " */",
];

/** Compiles the given sources (contents, in order) with the remap into the final layout. */
export async function compileSources(
  remap: string,
  sources: readonly string[],
  tailwind?: Awaited<ReturnType<typeof loadTailwind>>,
): Promise<string> {
  const { tw, themePath } = tailwind ?? (await loadTailwind());
  const names = themeVariableNames(readFileSync(themePath, "utf8"), remap);
  const input = platformInput(
    remap,
    sources.map((s) => rewriteThemeVars(s, names)),
  );
  const resolver: Resolver = async (id) => (id === "tailwindcss/theme" ? themePath : undefined);
  const compiler = await tw.compile(input, {
    base: SOURCE_DIR,
    onDependency: () => {},
    customCssResolver: resolver,
  });
  const css = compiler.build([]);
  const parts = sortParts(css, parseCss(css));
  const layered = dropImportant(quietOptimize(tw, parts.layered)).css.trim();
  // Tailwind's license banner (`/*! tailwindcss v… | MIT License … */`), kept as it emits it
  const banner = css.startsWith("/*!") ? [css.slice(0, css.indexOf("*/") + 2)] : [];
  return [
    ...banner,
    ...HEADER,
    "@layer properties;",
    "@layer theme, base, components, utilities;",
    ...parts.properties,
    ...(parts.fallback ? [parts.fallback] : []),
    layered,
    "",
  ].join("\n");
}

/** Reads the package sources in `ORDER` and compiles `platform.css`. */
export async function compilePlatformCss(): Promise<string> {
  const read = (f: string) => readFile(path.join(SOURCE_DIR, f), "utf8");
  const remap = await read(REMAP);
  const sources = await Promise.all(ORDER.map(read));
  return compileSources(remap, sources);
}
