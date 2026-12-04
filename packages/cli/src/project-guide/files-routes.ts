/**
 * Route patterns of a project's `src/pages/` files, as kit mode compares them with the routes it
 * injects (`@cloudhal/astro-renderer`'s `integration/kit.ts`, kept equal by a test): parameter
 * names dropped, so `[...slug]` is `[...path]`; Astro's private `_` files and `.d.ts` are no
 * routes. `cloudhal upgrade --files` uses them so kit mode never meets a collision it would fail
 * the build on. Linear `indexOf` scans. Pure.
 */

/** Route file extensions Astro reads in `src/pages/` (pages, then endpoints). */
const EXTENSIONS = [".astro", ".md", ".mdx", ".markdown", ".html", ".ts", ".js", ".mjs", ".mts"];
const PAGES = "src/pages/";

/** The pattern of a project file under `src/pages/` (project-relative), if it is a route. */
export function filePattern(p: string): string | undefined {
  if (!p.startsWith(PAGES)) return undefined;
  const relative = p.slice(PAGES.length);
  const ext = EXTENSIONS.find((e) => relative.endsWith(e));
  if (!ext || relative.endsWith(".d.ts")) return undefined;
  const segments = relative.slice(0, -ext.length).split("/");
  if (segments.some((s) => s.startsWith("_"))) return undefined;
  if (segments.at(-1) === "index") segments.pop();
  return `/${segments.join("/")}`;
}

/** A route's pattern with its parameter names dropped: `/[...slug]` and `/[...path]` are one. */
export function normalisePattern(pattern: string): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const open = pattern.indexOf("[", i);
    if (open < 0) break;
    const close = pattern.indexOf("]", open);
    if (close < 0) break;
    out += pattern.slice(i, open) + (pattern.startsWith("[...", open) ? "[...]" : "[]");
    i = close + 1;
  }
  return out + pattern.slice(i);
}
