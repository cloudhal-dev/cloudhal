/**
 * RFC-0045 step 8c: which sections a list-field change reaches through one-hop conditions. A
 * section of events naming `venue.city` uses events' `venue` (the reference) and places' `city`
 * (the target's list field), so unlisting, dropping, retyping or renaming either must see it. Pure
 * helpers over the site's definitions; the SQL is `section-uses.ts`'s.
 */
import type { SiteFields } from "../fields/types.ts";
import type { Cond } from "../node-sql.ts";
import { anyUse, type SectionRename, sectionHopUse, sectionUse } from "./section-uses.ts";

/** The listed single-target reference fields of other collections (or this one) naming `target`. */
export function hopReferences(
  site: SiteFields,
  target: string,
): { collection: string; ref: string }[] {
  const out: { collection: string; ref: string }[] = [];
  for (const [collection, settings] of Object.entries(site.collections ?? {}))
    for (const def of settings?.fields ?? [])
      if (
        def.type === "reference" &&
        def.collections.length === 1 &&
        def.collections[0] === target &&
        settings?.listFields?.includes(def.key)
      )
        out.push({ collection, ref: def.key });
  return out;
}

/**
 * Every section use of `collection`'s field `field`: its own conditions and order, conditions
 * through it when it is a reference (`field.x`), and one-hop conditions from collections whose
 * listed references name `collection` (`ref.field`); with `values`, only conditions comparing
 * with them.
 */
export function fieldSectionUse(
  site: SiteFields & { id: string },
  collection: string,
  field: string,
  values?: readonly string[],
): Cond {
  const own = sectionUse(site.id, collection, field, values);
  const isRef = site.collections?.[collection]?.fields?.some(
    (d) => d.key === field && d.type === "reference",
  );
  const hops = hopReferences(site, collection).map((h) =>
    sectionUse(site.id, h.collection, `${h.ref}.${field}`, values),
  );
  return anyUse([
    own,
    ...(isRef && !values ? [sectionHopUse(site.id, collection, field)] : []),
    ...hops,
  ]);
}

/** The section renames of `collection`'s field `from` → `to`, one-hop conditions included. */
export function renamesFor(
  site: SiteFields,
  collection: string,
  from: string,
  to: string,
): SectionRename[] {
  return [
    { collection, from, to },
    { collection, from, to, prefix: true },
    ...hopReferences(site, collection).map((h) => ({
      collection: h.collection,
      from: `${h.ref}.${from}`,
      to: `${h.ref}.${to}`,
    })),
  ];
}
