/**
 * RFC-0045 step 8b: what field operations make of `ReferenceValueSource`s. A source names two
 * fields: its own collection's reference (`field`) and, with `targetField`, a field of that
 * reference's one target collection, so a preset can depend on another collection's definitions.
 * These helpers find, rename and re-check those uses across collections. Pure.
 */
import type { StructuredDataSource } from "@cloudhal/core-contracts";
import type { SiteFields } from "../fields/types.ts";

type ReferenceSource = Extract<StructuredDataSource, { kind: "reference" }>;

/** The single target collection of `collection`'s reference field `key`, if it has exactly one. */
function targetOf(site: SiteFields, collection: string, key: string): string | undefined {
  const def = site.collections?.[collection]?.fields?.find((d) => d.key === key);
  if (def?.type !== "reference" || def.collections.length !== 1) return undefined;
  return def.collections[0];
}

/** Every reference source of the site, with where it sits and the collection it reads. */
function* referenceSources(site: SiteFields) {
  for (const [collection, settings] of Object.entries(site.collections ?? {}))
    for (const [path, source] of Object.entries(settings?.structuredData?.properties ?? {}))
      if (source?.kind === "reference")
        yield {
          collection,
          path,
          source,
          target: targetOf(site, collection, source.field),
        };
}

/**
 * Slash paths of reference sources that name `collection`'s field `key`: as the reference itself
 * (in `collection`'s own preset) or as the `targetField` of a reference to `collection` (in any
 * collection's preset).
 */
export function referenceSourceUses(site: SiteFields, collection: string, key: string): string[] {
  const out: string[] = [];
  for (const r of referenceSources(site)) {
    const at = `collections/${r.collection}/structuredData/properties/${r.path}`;
    if (r.collection === collection && r.source.field === key) out.push(`${at}/field`);
    if (r.target === collection && r.source.targetField === key) out.push(`${at}/targetField`);
  }
  return out;
}

/** The collections whose presets read a field of `collection` through a reference. */
export function presetsReading(site: SiteFields, collection: string): string[] {
  const out = new Set<string>();
  for (const r of referenceSources(site))
    if (r.target === collection && r.source.targetField !== undefined) out.add(r.collection);
  return [...out];
}

/**
 * `site` with `collection`'s field `from` renamed to `to` in every reference source: the
 * reference itself in `collection`'s preset, and `targetField` in presets that read `collection`.
 * Target collections are looked up before the rename (a renamed reference keeps its target).
 */
export function renameReferenceSources<S extends SiteFields>(
  site: S,
  collection: string,
  from: string,
  to: string,
): S {
  let changed = false;
  const collections = { ...site.collections };
  for (const [key, settings] of Object.entries(site.collections ?? {})) {
    const preset = settings?.structuredData;
    if (!preset) continue;
    let touched = false;
    const properties = Object.fromEntries(
      Object.entries(preset.properties).map(([path, source]) => {
        if (source?.kind !== "reference") return [path, source];
        const next: ReferenceSource = { ...source };
        if (key === collection && source.field === from) next.field = to;
        const target = targetOf(site, key, source.field) ?? targetOf(site, key, next.field);
        if (target === collection && source.targetField === from) next.targetField = to;
        if (next.field !== source.field || next.targetField !== source.targetField) touched = true;
        return [path, next];
      }),
    );
    if (touched) {
      changed = true;
      collections[key] = { ...settings, structuredData: { ...preset, properties } };
    }
  }
  return changed ? { ...site, collections } : site;
}
