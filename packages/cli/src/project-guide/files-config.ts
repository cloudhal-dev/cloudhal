/**
 * `astro.config.mjs` and `src/theme.ts` for `cloudhal upgrade --files` (RFC-0050 §8): whether the
 * config already turns kit mode on, adding `kit` to it when that is safe, and the snippets the
 * report prints instead (the `kit` option, and the `defineTheme({ templates })` an owner may add).
 *
 * Adding `kit` is safe in a released config (every release shipped one text) and in an edited one
 * that still has the starter's `comments` line exactly once, one `cloudhal({` call and no `kit`:
 * the option goes on the line after `comments`, as the thin starter has it. A released config
 * with every switch on becomes the thin starter's config, byte for byte. Plain `indexOf` scans
 * (hard rule 13). Pure.
 */
import { KIT_SWITCHES, type KitRoutes, type KitSwitch, ROUTE_TEMPLATES } from "./files-layout.ts";

/** The starter's last `cloudhal({ … })` option line before `kit`. */
export const COMMENTS_LINE = "      ...(project.comments ? { comments: project.comments } : {}),\n";

const KIT_COMMENT = [
  "      // Kit mode (RFC-0050 §5): the package serves the pages (`[...path]`), the layout, the locale\n",
  "      // middleware and these endpoints, each at the root and per path where it has one.\n",
];
const OFF_COMMENT =
  "      // A switch set to false: the project serves that endpoint itself (cloudhal upgrade --files).\n";
const KIT_PREFIX = "      kit: { routes: { ";
const KIT_SUFFIX = " } },\n";

export const ALL_ROUTES: KitRoutes = Object.fromEntries(KIT_SWITCHES.map((s) => [s, true])) as {
  [K in KitSwitch]: boolean;
};

const occurrences = (text: string, needle: string): number => {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) n++;
  return n;
};

/** The `kit` option as `cloudhal()` takes it, on one line. */
export function kitOption(routes: KitRoutes): string {
  return `kit: { routes: { ${KIT_SWITCHES.map((s) => `${s}: ${routes[s]}`).join(", ")} } }`;
}

/** The lines `upgrade --files` adds after the `comments` line (LF). */
export function kitLines(routes: KitRoutes): string {
  const off = KIT_SWITCHES.some((s) => !routes[s]);
  return `${KIT_COMMENT.join("")}${off ? OFF_COMMENT : ""}      ${kitOption(routes)},\n`;
}

export type ConfigState =
  /** No `kit`, and the option can be added (`withKit`). */
  | { readonly kind: "patchable" }
  /** `kit` with switches this command wrote (or the thin starter's). */
  | { readonly kind: "kit"; readonly routes: KitRoutes }
  /** A `kit` of the owner's: switches unknown. */
  | { readonly kind: "kit-own" }
  /** No `kit`, and no safe place for it: the report prints the snippet. */
  | { readonly kind: "unpatchable"; readonly why: string };

/** The switches of the one kit line this command writes, or `undefined`. */
function parseKitLine(text: string): KitRoutes | undefined {
  const start = text.indexOf(KIT_PREFIX);
  if (start < 0 || text.indexOf(KIT_PREFIX, start + 1) >= 0) return undefined;
  const end = text.indexOf(KIT_SUFFIX, start);
  if (end < 0) return undefined;
  const pairs = text.slice(start + KIT_PREFIX.length, end).split(", ");
  if (pairs.length !== KIT_SWITCHES.length) return undefined;
  const routes: Partial<Record<KitSwitch, boolean>> = {};
  for (const [i, s] of KIT_SWITCHES.entries()) {
    const pair = pairs[i];
    if (pair === `${s}: true`) routes[s] = true;
    else if (pair === `${s}: false`) routes[s] = false;
    else return undefined;
  }
  return routes as KitRoutes;
}

/** `text` (LF) with the kit lines removed, if it has exactly the lines this command writes. */
function withoutKit(text: string, routes: KitRoutes): string | undefined {
  const lines = kitLines(routes);
  const at = text.indexOf(lines);
  return at < 0 ? undefined : text.slice(0, at) + text.slice(at + lines.length);
}

/**
 * What `upgrade --files` can do with the project's config (LF text). `released` tells whether its
 * bytes are a released copy, or a released copy plus exactly the kit lines this command writes.
 */
export function configState(text: string, released: (t: string) => boolean): ConfigState {
  const routes = parseKitLine(text);
  if (routes) {
    const base = withoutKit(text, routes);
    if (base !== undefined && (released(base) || canPatch(base) === undefined))
      return { kind: "kit", routes };
  }
  if (text.includes("kit:") || text.includes("kit :")) return { kind: "kit-own" };
  if (released(text)) return { kind: "patchable" };
  const why = canPatch(text);
  return why === undefined ? { kind: "patchable" } : { kind: "unpatchable", why };
}

/** Why `kit` cannot be added to `text` safely, or `undefined` when it can. */
function canPatch(text: string): string | undefined {
  if (text.includes("kit")) return "it already mentions kit";
  if (occurrences(text, "cloudhal({") !== 1) return "it has no single cloudhal({ … }) call";
  if (occurrences(text, COMMENTS_LINE) !== 1)
    return "the starter's `comments` option line is not there exactly once";
  return undefined;
}

/** `text` with the kit lines after the `comments` line, in the file's own line endings. */
export function withKit(text: string, routes: KitRoutes): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const anchor = COMMENTS_LINE.replaceAll("\n", eol);
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error("astro.config.mjs: no place for kit");
  const end = at + anchor.length;
  return `${text.slice(0, end)}${kitLines(routes).replaceAll("\n", eol)}${text.slice(end)}`;
}

/** The snippet for a config this command cannot patch. */
export function kitSnippet(routes: KitRoutes): string {
  return [
    "// astro.config.mjs: add to the options of cloudhal({ … }) (RFC-0050 §5)",
    `${kitOption(routes)},`,
  ].join("\n");
}

/**
 * The `defineTheme` an owner may add to `src/theme.ts` once kit mode is on: the templates the
 * older route imported (those the project has), plus its named `components` and `blocks`. Kit
 * mode finds those templates by their paths until then (RFC-0050 §8.4).
 */
export function themeSnippet(
  has: (path: string) => boolean,
  named: { readonly components: boolean; readonly blocks: boolean },
): string {
  const templates = ROUTE_TEMPLATES.filter((t) => has(t.path));
  const byName = [...templates].sort((a, b) => (a.name < b.name ? -1 : 1));
  return [
    "// src/theme.ts: add (kit mode reads the default export first; your named exports keep working)",
    'import { defineTheme } from "@cloudhal/astro-renderer/view";',
    ...byName.map((t) => `import ${t.name} from "./components/${t.name}.astro";`),
    "",
    "export default defineTheme({",
    `  templates: { ${templates.map((t) => `${t.key}: ${t.name}`).join(", ")} },`,
    ...(named.components ? ["  components,"] : []),
    ...(named.blocks ? ["  blocks,"] : []),
    "});",
  ].join("\n");
}
