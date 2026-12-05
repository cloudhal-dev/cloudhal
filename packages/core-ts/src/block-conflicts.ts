/**
 * RFC-0051 §2 / ADR-0052: a theme block type named like a built-in at run time. The built-in wins
 * (rendering, the admin and the store use its schema) and the conflict is logged once, when the
 * registry is built, as one structured line. `cloudhal deploy` and `cloudhal dev` refuse such a
 * theme before it gets here (the CLI's name checks); this is for a theme that met a newer
 * Cloudhal, so a page never fails to render over a name. Worker-safe; imports nothing.
 */

/** The `event` of the log line. */
export const BLOCK_NAME_CONFLICT_EVENT = "cloudhal.block_name_conflict";

/**
 * Logs one `cloudhal.block_name_conflict` line (JSON, for Workers Logs and `wrangler tail`) for
 * the theme names a built-in shadows; nothing when there are none. A registry calls it once, so
 * the line is de-duplicated per registry.
 */
export function logBlockNameConflicts(names: readonly string[]): void {
  if (names.length === 0) return;
  console.warn(
    JSON.stringify({
      event: BLOCK_NAME_CONFLICT_EVENT,
      names: [...names].sort(),
      drawn: "built-in",
      fix: "rename the theme's block type, then move stored content with `cloudhal blocks rename <from> <to>`",
    }),
  );
}
