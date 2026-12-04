/**
 * The tool-owned part of a project's `package.json` (RFC-0049 §1, §6 step 2): the platform
 * dependency set, `@cloudhal/*` pinned exactly plus the toolchain that must move with it.
 * `mergeDependencySet` sets only those entries: each stays in the map it is already in, a missing
 * one goes into `dependencies`, and every other entry and field is kept in its order.
 * `scripts/template-plan.ts`'s `templatePackageJson` is not this: it replaces whole maps.
 *
 * Pure (no imports), like `guide-files.ts`.
 */

/** The third-party packages that move with `@cloudhal/*` (every `@cloudhal/*` name is in the set too). */
export const PLATFORM_TOOLCHAIN = [
  "astro",
  "@astrojs/cloudflare",
  "wrangler",
  "tailwindcss",
  "@tailwindcss/vite",
  "better-sqlite3",
] as const;

/** The maps a platform package may already be in; a missing one goes into the first. */
export const DEPENDENCY_MAPS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
export type DependencyMap = (typeof DEPENDENCY_MAPS)[number];

const CLOUDHAL_SCOPE = "@cloudhal/";

export function isPlatformPackage(name: string): boolean {
  return (
    name.startsWith(CLOUDHAL_SCOPE) || (PLATFORM_TOOLCHAIN as readonly string[]).includes(name)
  );
}

export interface DependencyChange {
  readonly name: string;
  readonly map: DependencyMap;
  /** The spec before; `null`: the package was missing and is added. */
  readonly from: string | null;
  readonly to: string;
}

type Json = Record<string, unknown>;

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The dependency maps of `pkg`, refusing one that is not an object of strings. */
function readMaps(pkg: Json): Partial<Record<DependencyMap, Record<string, string>>> {
  const out: Partial<Record<DependencyMap, Record<string, string>>> = {};
  for (const map of DEPENDENCY_MAPS) {
    const value = pkg[map];
    if (value === undefined) continue;
    if (!isMap(value) || Object.values(value).some((v) => typeof v !== "string"))
      throw new Error(`package.json's ${map} is not a map of package names to versions`);
    out[map] = value as Record<string, string>;
  }
  return out;
}

/** Every `@cloudhal/*` name in the project's dependency maps, sorted. */
export function cloudhalNames(pkg: Json): string[] {
  const names = new Set<string>();
  for (const deps of Object.values(readMaps(pkg)))
    for (const name of Object.keys(deps)) if (name.startsWith(CLOUDHAL_SCOPE)) names.add(name);
  return [...names].sort();
}

/**
 * The platform set as a starter's (installable) `package.json` names it: every platform package
 * in its dependency maps, with its spec.
 */
export function platformSpecsOf(starterPkg: Json): Record<string, string> {
  const out: Record<string, string> = {};
  for (const deps of Object.values(readMaps(starterPkg)))
    for (const [name, spec] of Object.entries(deps)) if (isPlatformPackage(name)) out[name] = spec;
  return out;
}

/**
 * `pkg` with every package of `specs` set: in each map it already appears in, else added at the
 * end of `dependencies` (created at the end of `pkg` when missing). Other entries, other fields
 * and key order are kept; `pkg` is not changed. `changes` lists what differs, by map then name.
 */
export function mergeDependencySet(
  pkg: Json,
  specs: Readonly<Record<string, string>>,
): { pkg: Json; changes: DependencyChange[] } {
  const maps = readMaps(pkg);
  const next: Partial<Record<DependencyMap, Record<string, string>>> = {};
  for (const [map, deps] of Object.entries(maps)) next[map as DependencyMap] = { ...deps };
  const changes: DependencyChange[] = [];
  for (const [name, to] of Object.entries(specs)) {
    const homes = DEPENDENCY_MAPS.filter((m) => maps[m] && Object.hasOwn(maps[m], name));
    if (homes.length === 0) {
      next.dependencies = { ...(next.dependencies ?? {}), [name]: to };
      changes.push({ name, map: "dependencies", from: null, to });
      continue;
    }
    for (const map of homes) {
      const deps = next[map] as Record<string, string>;
      const from = deps[name] as string;
      if (from === to) continue;
      deps[name] = to;
      changes.push({ name, map, from, to });
    }
  }
  const out: Json = { ...pkg };
  for (const [map, deps] of Object.entries(next)) out[map] = deps;
  const order = (c: DependencyChange) => DEPENDENCY_MAPS.indexOf(c.map);
  changes.sort((a, b) => order(a) - order(b) || (a.name < b.name ? -1 : Number(a.name > b.name)));
  return { pkg: out, changes };
}

/** Far above any real package.json; a larger one is refused, not parsed. */
export const PACKAGE_JSON_MAX_CHARS = 1024 * 1024;

export interface JsonStyle {
  /** The indent of the first indented line (spaces or a tab); "" for a one-line file. */
  readonly indent: string;
  readonly newline: "\n" | "\r\n";
  readonly finalNewline: boolean;
  /** The file starts with a byte order mark. */
  readonly bom: boolean;
}

/** How `text` is laid out, found by scanning (no pattern over the file, hard rule 13). */
export function jsonStyle(text: string): JsonStyle {
  const lf = text.indexOf("\n");
  const newline = lf > 0 && text[lf - 1] === "\r" ? "\r\n" : "\n";
  let indent = "";
  if (lf >= 0) {
    let i = lf + 1;
    const first = text[i];
    if (first === " " || first === "\t") {
      while (text[i] === first && i - lf <= 16) i++;
      indent = text.slice(lf + 1, i);
    } else indent = "  ";
  }
  return { indent, newline, finalNewline: text.endsWith("\n"), bom: text.charCodeAt(0) === 0xfeff };
}

/** `value` as JSON in `style`. */
export function formatJson(value: unknown, style: JsonStyle): string {
  const body = JSON.stringify(value, null, style.indent);
  const text = style.newline === "\n" ? body : body.split("\n").join("\r\n");
  return `${style.bom ? "\ufeff" : ""}${text}${style.finalNewline ? style.newline : ""}`;
}

/** `package.json`'s text, parsed: an object, after a length check. */
export function parsePackageJson(text: string): Json {
  if (text.length > PACKAGE_JSON_MAX_CHARS)
    throw new Error(`package.json is over ${PACKAGE_JSON_MAX_CHARS} characters: left as it is`);
  let data: unknown;
  try {
    data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new Error(`package.json: ${(e as Error).message}`);
  }
  if (!isMap(data)) throw new Error("package.json is not a JSON object");
  return data;
}
