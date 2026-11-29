/**
 * RFC-0045 step 8a: a condition on a reference field compares group ids, the values references
 * store (§1). An id given in a query may name any member of a group (a translation's own id, as
 * `list_entries` returns it beside `groupId`); it is read as its group's before the query is
 * parsed, on every path: the store's `queryContentEntries`, page writes (so a `contentList`
 * section stores group ids) and the renderer's `evaluateEntryQuery`. An id that names no entry of
 * the site stays as given and matches nothing. Pure but for `readGroupsOf`.
 */
import type { FieldCondition } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { isBeingRemoved } from "../fields/migration.ts";
import type { SiteFields } from "../fields/types.ts";

const referenceKeys = (site: SiteFields, collection: string): Set<string> =>
  new Set(
    (site.collections?.[collection]?.fields ?? [])
      .filter((d) => d.type === "reference" && !isBeingRemoved(d))
      .map((d) => d.key),
  );

/** The operand strings of `where`'s conditions on reference fields of `collection`. */
export function referenceQueryIds(
  site: SiteFields,
  collection: string,
  where: readonly FieldCondition[] | undefined,
): string[] {
  if (!Array.isArray(where) || where.length === 0) return [];
  const keys = referenceKeys(site, collection);
  if (keys.size === 0) return [];
  const out = new Set<string>();
  for (const c of where) {
    if (!keys.has(c?.field)) continue;
    if (typeof c.value === "string") out.add(c.value);
    if (Array.isArray(c.values)) for (const v of c.values) if (typeof v === "string") out.add(v);
  }
  return [...out];
}

/**
 * `where` with every operand of a reference condition read as its group (`groupOf`; unknown ids
 * stay). `in` values that become equal are kept once, in their first place. The same array when
 * nothing changes, so callers can tell.
 */
export function withGroupIds(
  site: SiteFields,
  collection: string,
  where: readonly FieldCondition[] | undefined,
  groupOf: (id: string) => string | undefined,
): readonly FieldCondition[] | undefined {
  if (!Array.isArray(where) || where.length === 0) return where;
  const keys = referenceKeys(site, collection);
  let changed = false;
  const map = (v: string) => {
    const g = groupOf(v) ?? v;
    if (g !== v) changed = true;
    return g;
  };
  const next = where.map((c): FieldCondition => {
    if (!keys.has(c?.field)) return c;
    const out: FieldCondition = { ...c };
    if (typeof c.value === "string") out.value = map(c.value);
    if (Array.isArray(c.values)) {
      const mapped = (c.values as readonly unknown[]).map((v) =>
        typeof v === "string" ? map(v) : v,
      );
      const unique = [...new Set(mapped)];
      if (unique.length !== mapped.length) changed = true;
      out.values = unique as NonNullable<FieldCondition["values"]>;
    }
    return out;
  });
  return changed ? next : where;
}

/** The group of each id that names an entry of the site (`COALESCE(translation.group, id)`). */
export async function readGroupsOf(
  sql: SqlDriver,
  siteId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await sql.all<{ id: string; g: string }>(
    `SELECT id, COALESCE(json_extract(body, '$.translation.group'), id) AS g FROM nodes
      WHERE site_id = ? AND kind = 'contentEntry' AND id IN (SELECT value FROM json_each(?))`,
    [siteId, JSON.stringify(ids)],
  );
  return new Map(rows.map((r) => [r.id, r.g]));
}

/** `where` with member ids read as their groups, from the store (any status). */
export async function canonicalWhere(
  sql: SqlDriver,
  site: SiteFields & { id: string },
  collection: string,
  where: readonly FieldCondition[] | undefined,
): Promise<readonly FieldCondition[] | undefined> {
  const ids = referenceQueryIds(site, collection, where);
  if (ids.length === 0) return where;
  const groups = await readGroupsOf(sql, site.id, ids);
  return withGroupIds(site, collection, where, (id) => groups.get(id));
}
