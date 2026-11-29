/**
 * RFC-0042 §4: which pages' `contentList` sections filter or sort a collection by a field. One SQL
 * predicate over a page body (`json_each` over its sections and their `where`), shared by
 * `updateSite`'s `list_field_in_use` refusal and its CAS guard (rule 4), and by the field
 * operations (rename rewrites those sections, removal and retyping refuse). sqlite and D1 alike.
 */
import type { Page } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import type { Cond } from "../node-sql.ts";

const LIST_SECTION =
  "json_extract(s.value, '$.kind') = 'contentList' AND json_extract(s.value, '$.collection') = ?";

/**
 * Pages of the site (table alias `p`) with a `contentList` section of `collection` that names
 * `field` in its `where` or `orderBy`; with `values`, only conditions on `field` whose `value` or
 * `values` hold one of them (a dropped select option).
 */
export function sectionUse(
  siteId: string,
  collection: string,
  field: string,
  values?: readonly string[],
): Cond {
  const head =
    "p.site_id = ? AND p.kind = 'page' AND EXISTS (SELECT 1 FROM json_each(p.body, '$.sections') s WHERE";
  if (values) {
    const list = JSON.stringify(values);
    return {
      sql: `${head} ${LIST_SECTION} AND EXISTS (SELECT 1 FROM json_each(s.value, '$.where') w
        WHERE json_extract(w.value, '$.field') = ? AND (json_extract(w.value, '$.value') IN (SELECT value FROM json_each(?))
          OR EXISTS (SELECT 1 FROM json_each(w.value, '$.values') v WHERE v.value IN (SELECT value FROM json_each(?))))))`,
      params: [siteId, collection, field, list, list],
    };
  }
  return {
    sql: `${head} ${LIST_SECTION} AND (json_extract(s.value, '$.orderBy.field') = ?
      OR EXISTS (SELECT 1 FROM json_each(s.value, '$.where') w WHERE json_extract(w.value, '$.field') = ?)))`,
    params: [siteId, collection, field, field],
  };
}

/** `NOT EXISTS` over a use: the guard that keeps "no section uses it" true until the CAS. */
export const noSectionUse = (use: Cond): Cond => ({
  sql: `NOT EXISTS (SELECT 1 FROM nodes p WHERE ${use.sql})`,
  params: use.params,
});

/** The pages a use matches, by path (what refusals name). */
export async function pagesUsing(sql: SqlDriver, use: Cond): Promise<Page[]> {
  const rows = await sql.all<{ body: string }>(
    `SELECT p.body FROM nodes p WHERE ${use.sql} ORDER BY json_extract(p.body, '$.path'), p.id`,
    use.params,
  );
  return rows.map((r) => JSON.parse(r.body) as Page);
}

/**
 * Pages with a `contentList` section of `collection` whose `where` names a field through the
 * reference `ref` (`ref.city`, RFC-0045 step 8c): the reference's own uses as a hop. A prefix
 * compare (`substr`), never a pattern (rule 13).
 */
export function sectionHopUse(siteId: string, collection: string, ref: string): Cond {
  const prefix = `${ref}.`;
  return {
    sql: `p.site_id = ? AND p.kind = 'page' AND EXISTS (SELECT 1 FROM json_each(p.body, '$.sections') s WHERE ${LIST_SECTION}
      AND EXISTS (SELECT 1 FROM json_each(s.value, '$.where') w WHERE substr(json_extract(w.value, '$.field'), 1, ?) = ?))`,
    params: [siteId, collection, prefix.length, prefix],
  };
}

/** Any of `uses` (one `Cond`; the first alone when there is one). */
export function anyUse(uses: readonly Cond[]): Cond {
  if (uses.length === 1) return uses[0] as Cond;
  return {
    sql: `(${uses.map((u) => `(${u.sql})`).join(" OR ")})`,
    params: uses.flatMap((u) => u.params),
  };
}

/** One field rename in sections: `from` → `to` in `collection`'s sections; `prefix`: `from.x` → `to.x`. */
export interface SectionRename {
  readonly collection: string;
  readonly from: string;
  readonly to: string;
  readonly prefix?: boolean | undefined;
}

function renameField(field: string, collection: string, renames: readonly SectionRename[]) {
  for (const r of renames) {
    if (r.collection !== collection) continue;
    if (!r.prefix && field === r.from) return r.to;
    if (r.prefix && field.startsWith(`${r.from}.`)) return `${r.to}${field.slice(r.from.length)}`;
  }
  return field;
}

/**
 * A page's `contentList` sections with `renames` applied to their `where` and `orderBy`;
 * undefined when none change. RFC-0045 step 8c: a rename also reaches one-hop conditions
 * (`renamesFor`).
 */
export function renameInSections(
  page: Page,
  renames: readonly SectionRename[],
): Page["sections"] | undefined {
  let changed = false;
  const sections = page.sections.map((section) => {
    if (section.kind !== "contentList") return section;
    const c = section.collection;
    const where = section.where?.map((w) => {
      const field = renameField(w.field, c, renames);
      return field === w.field ? w : { ...w, field };
    });
    const order = section.orderBy;
    const orderField = order ? renameField(order.field, c, renames) : undefined;
    const whereChanged = where?.some((w, i) => w !== section.where?.[i]) === true;
    const orderChanged = order !== undefined && orderField !== order.field;
    if (!whereChanged && !orderChanged) return section;
    changed = true;
    return {
      ...section,
      ...(whereChanged ? { where } : {}),
      ...(orderChanged && order ? { orderBy: { ...order, field: orderField as string } } : {}),
    } as typeof section;
  });
  return changed ? (sections as Page["sections"]) : undefined;
}
