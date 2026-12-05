/**
 * What `cloudhal doctor` reads from a theme's source without loading it (`theme.ts` imports
 * `.astro` files, which Node cannot): its markup version, its `blocks` map with each component's
 * import, and the CSS a project writes (`src/**\/*.css`, `.astro` `<style>` blocks). Plain
 * `indexOf` scanning over project files, never a regex (AGENTS.md rule 13): every scan moves
 * forward, so each is linear in the file's length.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { THEME_FILE } from "./files-layout.ts";

const isName = (c: string | undefined) =>
  c !== undefined &&
  ((c >= "a" && c <= "z") ||
    (c >= "A" && c <= "Z") ||
    (c >= "0" && c <= "9") ||
    c === "_" ||
    c === "$");
/** A CSS class name's characters: letters, digits, `-`, `_`, an escape, or any non-ASCII one. */
export const isClassChar = (c: string | undefined) =>
  c !== undefined && (isName(c) || c === "-" || c === "\\" || c.charCodeAt(0) >= 0x80);
const isSpace = (c: string | undefined) => c === " " || c === "\n" || c === "\t" || c === "\r";

/** Where the string that opens at `i` ends (its closing quote; a plain string's line end). */
function stringEnd(src: string, i: number): number {
  const q = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== q && (q === "`" || src[j] !== "\n"))
    j += src[j] === "\\" ? 2 : 1;
  return j;
}

/** `src` with its `//` and `/* *\/` comments blanked out; strings are left as they are. */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    const next = src[i + 1];
    if (c === '"' || c === "'" || c === "`") {
      const end = stringEnd(src, i);
      out += src.slice(i, end + 1);
      i = end + 1;
    } else if (c === "/" && (next === "/" || next === "*")) {
      const end = next === "/" ? src.indexOf("\n", i) : src.indexOf("*/", i + 2);
      out += " ";
      i = end < 0 ? src.length : next === "/" ? end : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** CSS with its `/* *\/` comments blanked out. */
export function stripCssComments(css: string): string {
  let out = "";
  let i = 0;
  for (let at = css.indexOf("/*"); at >= 0; at = css.indexOf("/*", i)) {
    out += `${css.slice(i, at)} `;
    const end = css.indexOf("*/", at + 2);
    i = end < 0 ? css.length : end + 2;
  }
  return out + css.slice(i);
}

/** Every place `word` stands as a whole identifier in `code`. */
function* tokens(code: string, word: string): Generator<number> {
  for (let at = code.indexOf(word); at >= 0; at = code.indexOf(word, at + word.length))
    if (!isName(code[at - 1]) && !isName(code[at + word.length])) yield at;
}

const skipSpace = (code: string, i: number) => {
  let j = i;
  while (isSpace(code[j])) j++;
  return j;
};

/** `markup: 1|2` (in `defineTheme`) or `export const markup = 1|2`; 1 when the theme sets none. */
export function themeMarkup(code: string): 1 | 2 {
  for (const at of tokens(code, "markup")) {
    let i = skipSpace(code, at + "markup".length);
    if (code[i] !== ":" && code[i] !== "=") continue;
    i = skipSpace(code, i + 1);
    const n = code[i];
    if ((n === "1" || n === "2") && !isName(code[i + 1])) return n === "2" ? 2 : 1;
  }
  return 1;
}

/** The text of the `{ … }` that starts at `open`, braces balanced; undefined when unclosed. */
function braced(code: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return code.slice(open + 1, i);
  }
  return undefined;
}

/** The leading identifier of `s` (after spaces and one quote), or "". */
function leadingName(s: string): string {
  let i = skipSpace(s, 0);
  if (s[i] === '"' || s[i] === "'") i++;
  const start = i;
  while (isName(s[i]) || s[i] === "-") i++;
  return s.slice(start, i);
}

/**
 * Where the object of a `blocks` at `at` opens: only `:` or `=`, spaces and a type name between
 * the word and its `{` (within 120 characters); -1 when it is not such a `blocks`.
 */
function objectAfter(code: string, at: number): number {
  let i = at + "blocks".length;
  const stop = Math.min(code.length, i + 120);
  while (i < stop && code[i] !== "{") {
    const c = code[i];
    if (!(isSpace(c) || isName(c) || c === ":" || c === "=" || c === "<" || c === ">")) return -1;
    i++;
  }
  const between = code.slice(at, i);
  return code[i] === "{" && (between.indexOf(":") >= 0 || between.indexOf("=") >= 0) ? i : -1;
}

/**
 * The `blocks` map (`blocks: { Tabs: MyTabs }` in `defineTheme`, or `export const blocks = { … }`
 * with an optional type): key → the identifier it names. Shorthand `{ Tabs }` names `Tabs`.
 */
export function themeBlocks(code: string): Map<string, string> {
  const out = new Map<string, string>();
  let resume = 0;
  for (const at of tokens(code, "blocks")) {
    const open = at < resume ? -1 : objectAfter(code, at);
    if (open < 0) continue;
    const body = braced(code, open);
    // Unclosed: no later object can close either.
    if (body === undefined) break;
    resume = open + body.length + 2;
    for (const entry of body.split(",")) {
      const colon = entry.indexOf(":");
      const key = leadingName(colon < 0 ? entry : entry.slice(0, colon));
      const value = colon < 0 ? key : leadingName(entry.slice(colon + 1));
      if (key && value) out.set(key, value);
    }
  }
  return out;
}

/** Default imports: identifier → module specifier (`import MyTabs from "./components/T.astro"`). */
export function defaultImports(code: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const at of tokens(code, "import")) {
    let i = skipSpace(code, at + "import".length);
    const name = leadingName(code.slice(i, i + 200));
    if (!name || name === "type" || code[i] === '"' || code[i] === "'") continue;
    i = skipSpace(code, i + name.length);
    if (code.slice(i, i + 4) !== "from" || isName(code[i + 4])) continue;
    i = skipSpace(code, i + 4);
    const q = code[i];
    if (q !== '"' && q !== "'") continue;
    const spec = code.slice(i + 1, i + 500);
    const end = spec.indexOf(q);
    if (end >= 0) out.set(name, spec.slice(0, end));
  }
  return out;
}

export interface ThemeSource {
  /** Project-relative, `/`-separated. */
  readonly file: string;
  readonly markup: 1 | 2;
  /** `blocks` key → the project-relative component file it imports (relative imports only). */
  readonly components: ReadonlyMap<string, string>;
}

/** `src/theme.ts` read as text; undefined without one. */
export async function readThemeSource(projectDir: string): Promise<ThemeSource | undefined> {
  const text = await readFile(path.join(projectDir, THEME_FILE), "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  const code = stripComments(text);
  const imports = defaultImports(code);
  const components = new Map<string, string>();
  for (const [key, name] of themeBlocks(code)) {
    const spec = imports.get(name);
    if (!spec?.startsWith(".")) continue;
    const rel = path.posix.join(path.posix.dirname(THEME_FILE), spec);
    if (!rel.startsWith("../")) components.set(key, rel);
  }
  return { file: THEME_FILE, markup: themeMarkup(code), components };
}

/**
 * The project's own styles: each `src/**\/*.css` file, and each `.astro` file's `<style>` blocks.
 * A walk of its own that never follows a symlink or enters `node_modules` (see `snapshotFiles` in
 * the doctor tests: recursive `readdir` follows linked folders on some Node versions).
 */
export async function projectStyles(
  projectDir: string,
): Promise<{ readonly path: string; readonly css: string }[]> {
  const out: { path: string; css: string }[] = [];
  const walk = async (rel: string): Promise<void> => {
    const entries = await readdir(path.join(projectDir, rel), { withFileTypes: true }).catch(
      () => [],
    );
    for (const e of entries) {
      const child = `${rel}/${e.name}`;
      if (e.isDirectory() && e.name !== "node_modules") await walk(child);
      else if (e.isFile() && (e.name.endsWith(".css") || e.name.endsWith(".astro"))) {
        const text = await readFile(path.join(projectDir, child), "utf8");
        out.push({ path: child, css: e.name.endsWith(".css") ? text : styleBlocks(text) });
      }
    }
  };
  await walk("src");
  return out.sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}

/** An `.astro` file's `<style …>…</style>` contents, joined. */
export function styleBlocks(astro: string): string {
  const parts: string[] = [];
  for (let at = astro.indexOf("<style"); at >= 0; at = astro.indexOf("<style", at + 6)) {
    if (isClassChar(astro[at + 6])) continue;
    const open = astro.indexOf(">", at);
    if (open < 0) break;
    const close = astro.indexOf("</style>", open);
    parts.push(astro.slice(open + 1, close < 0 ? astro.length : close));
    if (close < 0) break;
    at = close;
  }
  return parts.join("\n");
}
