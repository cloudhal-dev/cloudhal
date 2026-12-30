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
