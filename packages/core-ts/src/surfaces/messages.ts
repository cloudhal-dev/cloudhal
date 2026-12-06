/**
 * Refusal wording that names what is valid (#413 P0; after UI SDK's agent errors): a model that
 * reads which names, props or ids exist fixes its call in one more try instead of guessing.
 * RFC-0054 §5 ranks alternatives by intent and adds `reason`; the pattern table is here because
 * `blocks.ts` is at its size limit.
 */
import { aliasOf, SUGGESTED, whyOf } from "./catalog/aliases.ts";
import type { Catalog } from "./catalog/index.ts";
import { CATALOG_VERSION } from "./catalog/version.ts";
import { distance } from "./shared.ts";

/** What kind of refusal an issue is (RFC-0054 §5), for clients that act on it. */
export type IssueReason =
  | "unknown_component"
  | "unknown_prop"
  | "wrong_child"
  | "missing_id"
  | "overlay_target"
  | "pattern"
  | "needs_person"
  | "form_sensitive_text";

/** Refusals an agent cannot fix by writing differently (RFC-0054 §5). */
export type NeedsPersonCode =
  | "catalog_unsupported"
  | "omitted_by_theme"
  | "forms_off"
  | "forms_no_destination"
  | "forms_notice_missing"
  | "captions_missing";

export interface NeedsPerson {
  readonly code: NeedsPersonCode;
  /** What the person does, in English (Studio words it by `code`). */
  readonly action: string;
}

export const NEEDS_PERSON_ACTIONS: Readonly<Record<NeedsPersonCode, string>> = {
  catalog_unsupported: "deploy the current site Worker (cloudhal deploy)",
  omitted_by_theme: "use a theme that draws it, or change the theme's catalog omit list",
  forms_off: "turn on the site's forms",
  forms_no_destination: "add a destination for the form in the site's form settings",
  forms_notice_missing:
    "write the site's notice for the form's purpose in the site's form settings",
  captions_missing: "upload a caption track in the page's language",
};

export const needsPerson = (code: NeedsPersonCode): NeedsPerson => ({
  code,
  action: NEEDS_PERSON_ACTIONS[code],
});

/** At most `n` items of a list, then "…" when there were more. */
export function listSome(items: readonly string[], n = 12): string {
  return items.length > n ? `${items.slice(0, n).join(", ")}, …` : items.join(", ");
}

type PropShape = {
  readonly type?: string;
  readonly enum?: readonly unknown[];
  readonly format?: string;
};

/** A prop in a few words: `tone (neutral|info|…)`, `label (required)`, `count (integer)`. */
function propKind(name: string, s: unknown, required: boolean): string {
  const p = (typeof s === "object" && s !== null ? s : {}) as PropShape;
  const parts: string[] = [];
  if (required) parts.push("required");
  if (p.enum)
    parts.push(p.enum.length > 3 ? `${p.enum.slice(0, 3).join("|")}|…` : p.enum.join("|"));
  else if (p.format) parts.push(p.format);
  else if (p.type && p.type !== "string") parts.push(p.type === "array" ? "list" : p.type);
  return parts.length ? `${name} (${parts.join(", ")})` : name;
}

/**
 * For an unknown prop: "Did you mean …?" when one prop is ≤ 2 edits away, then the props the
 * component or object takes, each with its kind.
 */
export function notAProp(
  s: { properties: Record<string, unknown>; required?: readonly string[] },
  key?: string,
): { message: string; reason: "unknown_prop" } {
  const names = Object.keys(s.properties);
  const near = key ? names.filter((n) => distance(n.toLowerCase(), key.toLowerCase()) <= 2) : [];
  const kinds = names.map((n) => propKind(n, s.properties[n], s.required?.includes(n) ?? false));
  const mean = near.length === 1 ? `Did you mean ${near[0]}? ` : "";
  return {
    message: `not a prop. ${mean}The props are ${listSome(kinds, 20)}`,
    reason: "unknown_prop",
  };
}

/** The `names` closest to `name` by edit distance (case ignored), nearest first. */
export function closestNames(name: string, names: readonly string[], n = 3): string[] {
  const lower = name.toLowerCase().slice(0, 100);
  return names
    .map((c) => ({ c, d: distance(c.toLowerCase(), lower) }))
    .sort((a, b) => a.d - b.d || a.c.localeCompare(b.c))
    .slice(0, n)
    .map((x) => x.c);
}

/**
 * RFC-0054 §5's one ranking, over the names a site offers: a removed entry's replacement (`first`),
 * an alias's target, the primitives whose `suggestFor` lists the name, then edit distance.
 */
export function rankAlternatives(
  name: string,
  offered: readonly string[],
  first?: string,
  n = 3,
): string[] {
  const has = new Set(offered);
  const out: string[] = [];
  const add = (x: string | undefined) => {
    if (x && has.has(x) && !out.includes(x)) out.push(x);
  };
  add(first);
  add(aliasOf(name)?.target);
  for (const s of SUGGESTED.get(name.toLowerCase()) ?? []) add(s);
  for (const c of closestNames(name, offered, n + out.length)) add(c);
  return out.slice(0, n);
}

/** `Carousel (slides a reader moves through), Lightbox (…)`: names with what each is for. */
export const namedWithWhy = (names: readonly string[]): string =>
  names
    .map((x) => {
      const why = whyOf(x);
      return why ? `${x} (${why})` : x;
    })
    .join(", ");

/** The catalog's names a refusal offers for `name`, ranked by intent, then edit distance. */
export function closestComponents(name: string, catalog: Catalog, n = 3): string[] {
  return rankAlternatives(name, catalog.names(), undefined, n);
}

/** For a component the catalog lacks: its closest names, with what each is for, and the list. */
export function unknownComponent(name: string, catalog: Catalog): string {
  const close = closestComponents(name, catalog);
  return `"${name}" is not in the catalog (${catalog.id} (${CATALOG_VERSION})). Closest: ${namedWithWhy(close)}; get_catalog lists all ${catalog.names().length}`;
}

/** The forms prop patterns take, in words, with an example (RFC-0054 §5). */
const PATTERNS: Readonly<Record<string, string>> = {
  "^[a-z0-9]+(?:-[a-z0-9]+)*$":
    'lowercase letters and digits, words joined by -, like "price-note"',
  "^[a-z][a-z0-9-]{0,40}$":
    'a lowercase letter, then lowercase letters, digits and -, like "pricing"',
  "^[A-Z]{3}$": 'a three-letter currency code in capitals, like "EUR"',
  "^/[^\\s]{0,199}$": 'a pointer into the surface\'s data starting with /, like "/rows"',
};

/** `value` as lowercase words joined by `-`, by a scanner (hard rule 13); "" when nothing is left. */
function slugOf(value: string): string {
  let out = "";
  let dash = false;
  for (const ch of value.slice(0, 200).toLowerCase()) {
    const ok = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9");
    if (ok) {
      if (dash && out) out += "-";
      out += ch;
      dash = false;
    } else dash = true;
  }
  return out;
}

/** A fix that fits `pattern`, when one is plain to see. */
function patternFix(pattern: string, value: string): string | undefined {
  if (pattern === "^[A-Z]{3}$") {
    const up = value.trim().toUpperCase();
    return up.length === 3 && [...up].every((c) => c >= "A" && c <= "Z") ? up : undefined;
  }
  const slug = slugOf(value);
  if (!slug || slug === value) return undefined;
  if (pattern === "^[a-z0-9]+(?:-[a-z0-9]+)*$") return slug;
  if (pattern === "^[a-z][a-z0-9-]{0,40}$")
    return slug.length <= 41 && slug[0] !== undefined && slug[0] >= "a" ? slug : undefined;
  return undefined;
}

/** For a string outside its prop's pattern: the form in words and, when plain, the fixed value. */
export function patternIssue(
  pattern: string,
  value: string,
): { message: string; reason: "pattern" } {
  const form = PATTERNS[pattern];
  if (!form) return { message: "not in the expected form", reason: "pattern" };
  const fix = patternFix(pattern, value);
  return {
    message: `not in the expected form: ${form}${fix ? `; did you mean "${fix}"?` : ""}`,
    reason: "pattern",
  };
}
