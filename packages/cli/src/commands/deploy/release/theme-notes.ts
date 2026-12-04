/**
 * What the theme check of `deploy --release` says about each changed file (RFC-0049, "Compatibility
 * & migration"): the refusal itself is unchanged, only its message explains it from the starter
 * index. A changed (or added) file that is a released copy is that release's (the project was made
 * with an older CLI); a platform file that matches no release is edited, and its hook is named.
 *
 * RFC-0050 §8: this CLI's starter is the thin layout. A project that still has its own catch-all
 * route, or released copies of other platform files the thin starter no longer ships (the
 * endpoints, `Base.astro`, the package stylesheets …), is in the older release layout, and the
 * message says so.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { compareVersionText } from "../../../project-guide/semver-range.ts";
import { hookFor, releasesOf } from "../../../project-guide/starter-index.ts";
import type { ThemeDifference } from "./theme-check.ts";

/** Indexed starter files are far smaller; a larger one is not read for a note. */
const MAX_NOTED_BYTES = 8 * 1024 * 1024;

export interface ThemeNote {
  /** The newest release whose copy the file is, when it is one. */
  readonly release?: string;
  /** The hook of an edited platform file. */
  readonly hook?: string;
}

/** The note for each changed file the starter index knows, by path. */
export async function themeNotes(
  projectDir: string,
  diffs: readonly ThemeDifference[],
): Promise<Map<string, ThemeNote>> {
  const notes = new Map<string, ThemeNote>();
  for (const d of diffs) {
    if (d.change === "missing" || d.path.startsWith("../") || d.path.includes("#")) continue;
    const abs = path.join(projectDir, d.path);
    const info = await stat(abs).catch(() => undefined);
    if (!info?.isFile() || info.size > MAX_NOTED_BYTES) continue;
    const releases = releasesOf(d.path, new Uint8Array(await readFile(abs)));
    const release = releases[releases.length - 1];
    const hook = hookFor(d.path);
    if (release) notes.set(d.path, { release });
    else if (hook) notes.set(d.path, { hook });
  }
  return notes;
}

/** The note as the line's suffix. */
export function noteText(note: ThemeNote): string {
  if (note.release)
    return ` (the copy released with ${note.release}: \`cloudhal deploy\` builds it as it is)`;
  return note.hook ? ` (edited platform file; use instead: ${note.hook})` : "";
}

/** The sentence after the list when some files are an older release's copies. */
export function olderReleaseAdvice(notes: ReadonlyMap<string, ThemeNote>): string {
  const releases = [...new Set([...notes.values()].flatMap((n) => (n.release ? [n.release] : [])))];
  if (releases.length === 0) return "";
  releases.sort((a, b) => compareVersionText(a, b) ?? 0);
  return `\nFiles marked "released with" are copies an older release shipped (${releases.join(", ")}), not edits: the project was made with an older CLI. Run \`cloudhal deploy\` without --release to build it as it is.`;
}

/** The catch-all route of a starter before the thin layout. */
export const OLD_LAYOUT_ROUTE = "src/pages/[...path].astro";

/**
 * The files that put the project in the older release layout: the catch-all route (released or
 * edited), and released copies of other platform files this CLI's starter no longer ships.
 */
export function olderLayoutSigns(
  diffs: readonly ThemeDifference[],
  notes: ReadonlyMap<string, ThemeNote>,
): string[] {
  return diffs
    .filter(
      (d) =>
        d.change === "added" &&
        (d.path === OLD_LAYOUT_ROUTE ||
          (notes.get(d.path)?.release !== undefined && hookFor(d.path) !== undefined)),
    )
    .map((d) => d.path);
}

/** The sentence after the list when the project is in the older release layout. */
export function olderLayoutAdvice(
  diffs: readonly ThemeDifference[],
  notes: ReadonlyMap<string, ThemeNote>,
): string {
  const signs = olderLayoutSigns(diffs, notes);
  if (signs.length === 0) return "";
  const first = signs.includes(OLD_LAYOUT_ROUTE) ? OLD_LAYOUT_ROUTE : (signs[0] as string);
  const more = signs.length > 1 ? ` and ${signs.length - 1} more` : "";
  return `\nThis project has the older release layout: it keeps its own copies of the routes, layout and platform stylesheets (\`${first}\`${more}) that this CLI's theme takes from @cloudhal/astro-renderer (the thin layout, RFC-0050). Deploy it as it is with \`cloudhal deploy\` (without --release), or move it to the thin layout: run \`cloudhal upgrade\`, the install it prints, then \`cloudhal upgrade --files\` (\`--dry-run\` shows the plan first).`;
}
