/**
 * What the theme check of `deploy --release` says about each changed file (RFC-0049, "Compatibility
 * & migration"): the refusal itself is unchanged, only its message explains it from the starter
 * index. A changed file that is a released copy is that release's (the project was made with an
 * older CLI); a changed platform file that matches no release is edited, and its hook is named.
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
    if (d.change !== "changed" || d.path.startsWith("../") || d.path.includes("#")) continue;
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
