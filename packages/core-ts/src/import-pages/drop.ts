/**
 * Drops what the site's import in pages has staged (RFC-0063 §4, #986): the next import when it
 * starts, and a sweep, which has the site only once no import does. Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";

/** `site_imports` last, so that a row there says whether the others may have any. */
export function dropImports(siteId: string, when?: SqlStatement): SqlStatement[] {
  const and = when ? ` AND ${when.sql}` : "";
  const params = [siteId, ...(when?.params ?? [])];
  return [
    { sql: `DELETE FROM site_import_nodes WHERE site_id = ?${and}`, params },
    { sql: `DELETE FROM site_import_bodies WHERE site_id = ?${and}`, params },
    { sql: `DELETE FROM site_imports WHERE site_id = ?${and}`, params },
  ];
}

/**
 * Drops what the abandoned imports of other sites left: those whose hold has lapsed, which may not
 * go on anyway. A site whose first push stopped has no nodes, so no sweep ever comes by it.
 */
export function dropLapsedImports(at: string): SqlStatement[] {
  const lapsed = `site_id IN (SELECT i.site_id FROM site_imports i LEFT JOIN gc_state g ON g.site_id = i.site_id
  WHERE i.state = 'open' AND (g.lease_until IS NULL OR g.lease_until < ?))`;
  return [
    { sql: `DELETE FROM site_import_nodes WHERE ${lapsed}`, params: [at] },
    { sql: `DELETE FROM site_import_bodies WHERE ${lapsed}`, params: [at] },
    { sql: `DELETE FROM site_imports WHERE ${lapsed}`, params: [at] },
  ];
}
