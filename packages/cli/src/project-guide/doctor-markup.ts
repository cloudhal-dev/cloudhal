/**
 * `cloudhal doctor`'s RFC-0052 checks, read from the theme's source without loading it
 * (`theme-scan.ts`, `indexOf` scanning only):
 *
 * - `override_missing_slots` (warn): a `blocks` key naming a primitive whose runtime module binds
 *   by slot (`overrideSlots`: today Tabs, under `markup: 2`), whose component file shows no sign
 *   of a slot the module needs: a `slots("<part>")`/`slotAttrs(…"<part>"…)` call or a literal
 *   `data-slot="<slot>"`; a slot of a child primitive (`tabs-panel`) also counts as kept when the
 *   component renders its children (`<slot`).
 * - `legacy_markup_selectors`: project CSS on the `ch-` classes markup 1 writes and markup 2 does
 *   not (`legacyOnlyClasses`, from the specs the golden file's `markup` section is made of): warn
 *   under `markup: 2` (the rules no longer match), info under markup 1 (they stop matching at
 *   catalog major 2).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  legacyOnlyClasses,
  type MarkupVersion,
  overrideSlots,
  type PrimitiveSpec,
  primitiveSpec,
} from "@cloudhal/core-ts/surfaces";
import type { DoctorContext } from "./doctor-context.ts";
import {
  isClassChar,
  projectStyles,
  readThemeSource,
  stripCssComments,
  type ThemeSource,
} from "./theme-scan.ts";

export interface MarkupFound {
  readonly message: string;
  readonly paths: readonly string[];
  readonly level?: "warn" | "info";
}

/** The part of `spec` whose slot is `slot` in this markup, if it is one of the spec's own. */
function ownPart(spec: PrimitiveSpec, slot: string, markup: MarkupVersion): string | undefined {
  if (slot !== spec.slot && !slot.startsWith(`${spec.slot}-`)) return undefined;
  const parts = { ...spec.parts, ...(markup === 2 ? spec.markupParts?.[2] : undefined) };
  const part = slot === spec.slot ? "root" : slot.slice(spec.slot.length + 1);
  return Object.hasOwn(parts, part) && parts[part] ? part : undefined;
}

/** A `slots(`/`slotAttrs(` call in `text` that names `part` as a string. */
function callsPart(text: string, part: string): boolean {
  const quoted = [`"${part}"`, `'${part}'`, `\`${part}\``];
  for (const call of ["slots(", "slotAttrs("])
    for (let at = text.indexOf(call); at >= 0; at = text.indexOf(call, at + call.length)) {
      if (isClassChar(text[at - 1])) continue;
      const window = text.slice(at + call.length, at + 200);
      const end = window.indexOf(")");
      const args = end < 0 ? window : window.slice(0, end);
      if (quoted.some((q) => args.indexOf(q) >= 0)) return true;
    }
  return false;
}

/** The slots `text` (a component's source) shows no sign of keeping. */
export function missingSlots(text: string, spec: PrimitiveSpec, markup: MarkupVersion): string[] {
  return overrideSlots(spec, markup).filter((slot) => {
    if (text.indexOf(`data-slot="${slot}"`) >= 0 || text.indexOf(`data-slot='${slot}'`) >= 0)
      return false;
    const part = ownPart(spec, slot, markup);
    if (part) return !callsPart(text, part);
    return text.indexOf("<slot") < 0;
  });
}

async function overrideFindings(theme: ThemeSource, projectDir: string) {
  const found: { key: string; file: string; missing: string[] }[] = [];
  for (const [key, file] of theme.components) {
    const spec = primitiveSpec(key);
    if (!spec || overrideSlots(spec, theme.markup).length === 0) continue;
    const text = await readFile(path.join(projectDir, file), "utf8").catch(() => undefined);
    if (text === undefined) continue;
    const missing = missingSlots(text, spec, theme.markup);
    if (missing.length) found.push({ key, file, missing });
  }
  return found;
}

export async function overrideMissingSlots(ctx: DoctorContext): Promise<MarkupFound | undefined> {
  const theme = await readThemeSource(ctx.projectDir);
  if (!theme) return undefined;
  const found = await overrideFindings(theme, ctx.projectDir);
  if (found.length === 0) return undefined;
  const list = found.map((f) => `${f.key} in ${f.file}: ${f.missing.join(", ")}`).join("; ");
  return {
    message: `${found.length} theme component(s) for a primitive lack slots its runtime module binds by (${list}): spread \`slots(part)\` from the component's props, e.g. \`<div {...slots("list")}>\`, or the module leaves them inert (RFC-0052 §5; render_page's override-slots check shows the drawn page)`,
    paths: found.map((f) => f.file),
  };
}

/** The legacy classes `css` uses as whole class names (`.ch-tabs`, not `.ch-tabs__tab` for it). */
export function legacySelectors(css: string, classes: readonly string[]): string[] {
  const text = stripCssComments(css);
  return classes.filter((c) => {
    const needle = `.${c}`;
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length))
      if (!isClassChar(text[at + needle.length])) return true;
    return false;
  });
}

export async function legacyMarkupSelectors(ctx: DoctorContext): Promise<MarkupFound | undefined> {
  const classes = legacyOnlyClasses();
  const hits = (await projectStyles(ctx.projectDir))
    .map((s) => ({ path: s.path, used: legacySelectors(s.css, classes) }))
    .filter((h) => h.used.length > 0);
  if (hits.length === 0) return undefined;
  const markup = (await readThemeSource(ctx.projectDir))?.markup ?? 1;
  const used = [...new Set(hits.flatMap((h) => h.used))].sort().map((c) => `.${c}`);
  const what = `${hits.length} stylesheet(s) use classes markup 1 writes and markup 2 does not (${used.join(", ")})`;
  return markup === 2
    ? {
        message: `${what}: the theme renders markup 2, so these rules no longer match; style the parts by data-slot instead (RFC-0052 §3)`,
        paths: hits.map((h) => h.path),
        level: "warn",
      }
    : {
        message: `${what}: these stop matching at catalog major 2, or when the theme sets markup: 2; style the parts by data-slot instead (RFC-0052 §3)`,
        paths: hits.map((h) => h.path),
        level: "info",
      };
}
