/**
 * RFC-0050 §4: hand-written reads of Tailwind's theme variables (`var(--spacing)`,
 * `var(--text-sm)`, `var(--text-4xl)`) become `--theme(--…)`, which the compile resolves to the
 * value (the theme is imported `inline`): `platform.css` emits no theme variables of its own, so a
 * bare `var(--spacing)` would read whatever the project happens to define. An `indexOf` scanner,
 * no regular expression (hard rule 13).
 */
import { type CssNode, parseCss, propertyOf } from "./css-tree.ts";

const NAME_CHAR = (c: string) =>
  (c >= "a" && c <= "z") ||
  (c >= "A" && c <= "Z") ||
  (c >= "0" && c <= "9") ||
  c === "-" ||
  c === "_";

/** Rewrites `var(--name)` (no fallback) to `--theme(--name)` for every name in `names`. */
export function rewriteThemeVars(css: string, names: ReadonlySet<string>): string {
  const OPEN = "var(--";
  let out = "";
  let last = 0;
  let at = css.indexOf(OPEN);
  while (at >= 0) {
    let end = at + OPEN.length;
    while (end < css.length && NAME_CHAR(css[end] as string)) end++;
    const name = `--${css.slice(at + OPEN.length, end)}`;
    if (css[end] === ")" && names.has(name)) {
      out += `${css.slice(last, at)}--theme(${name})`;
      last = end + 1;
    }
    at = css.indexOf(OPEN, end);
  }
  return out + css.slice(last);
}

function collectThemeNames(nodes: readonly CssNode[], into: Set<string>, inTheme: boolean): void {
  for (const node of nodes) {
    if (node.kind === "decl" && inTheme) {
      const name = propertyOf(node);
      if (name.startsWith("--")) into.add(name);
    }
    if (node.children)
      collectThemeNames(
        node.children,
        into,
        inTheme || (node.kind === "at" && node.prelude.startsWith("@theme")),
      );
  }
}

/** The variable names the `@theme` blocks of these stylesheets declare. */
export function themeVariableNames(...stylesheets: string[]): Set<string> {
  const names = new Set<string>();
  for (const css of stylesheets) collectThemeNames(parseCss(css), names, false);
  return names;
}
