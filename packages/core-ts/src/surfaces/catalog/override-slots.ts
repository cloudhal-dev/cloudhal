/**
 * RFC-0052 §5–§6: what a theme's own component for a primitive must keep, and the classes markup 2
 * no longer writes. Both read the specs and `RUNTIME_MODULES`, the data the golden file's `markup`
 * and `runtime` sections are made of, so the preview marker (astro-renderer), `render_page`'s
 * `override-slots` check and `cloudhal doctor`'s `override_missing_slots` and
 * `legacy_markup_selectors` agree. Data and pure functions only, Worker-safe.
 */
import { RUNTIME_MODULES } from "./runtime-modules.ts";
import type { MarkupVersion, PrimitiveSpec } from "./spec.ts";
import { SPECS } from "./specs/index.ts";

/**
 * Modules loaded for one markup version only: the surface wrapper loads `tabs` for markup 2 (its
 * markup 1 is radios and CSS, which no module binds).
 */
const MODULE_MARKUP: Readonly<Record<string, MarkupVersion>> = { tabs: 2 };

/**
 * The `data-slot` values an override of this primitive must carry in its subtree (children
 * included) for the primitive's runtime module to bind: the module's `binds`, where the module runs
 * in this markup; empty for a primitive without a runtime or one whose module binds by no slot.
 */
export function overrideSlots(
  spec: Pick<PrimitiveSpec, "runtime">,
  markup: MarkupVersion,
): readonly string[] {
  const name = spec.runtime;
  if (!name || !Object.hasOwn(RUNTIME_MODULES, name)) return [];
  const only = Object.hasOwn(MODULE_MARKUP, name) ? MODULE_MARKUP[name] : undefined;
  if (only !== undefined && only !== markup) return [];
  return RUNTIME_MODULES[name]?.binds ?? [];
}

/** The built-in primitive named `name`, if any (a theme's block type is not one). */
export function primitiveSpec(name: string, specs: readonly PrimitiveSpec[] = SPECS) {
  return specs.find((s) => s.name === name);
}

/**
 * The frozen `ch-` classes markup 1 writes and markup 2 does not, sorted (`ch-tabs`,
 * `ch-tabs__radio`, …): a part dropped in markup 2, or one whose markup-2 form has another class or
 * none. A theme rule on one of these matches nothing in markup 2.
 */
export function legacyOnlyClasses(specs: readonly PrimitiveSpec[] = SPECS): string[] {
  const out = new Set<string>();
  for (const s of specs) {
    const v2 = s.markupParts?.[2];
    if (!v2) continue;
    for (const [part, p] of Object.entries(s.parts)) {
      if (!p.legacyClass) continue;
      const next = Object.hasOwn(v2, part) ? v2[part] : p;
      if (next?.legacyClass !== p.legacyClass) out.add(p.legacyClass);
    }
  }
  return [...out].sort();
}
