/**
 * #663: release notes stay under GitHub's 125,000-character limit on a release body. 0.14.0's
 * notes were 125,903 characters from 109 entries, and `gh release create` answered HTTP 422.
 */
import { describe, expect, it } from "vitest";
import {
  CUT_MARK,
  cutEntry,
  fitEntries,
  joinedLength,
  RELEASE_NOTES_MAX,
} from "../../../scripts/release-notes-fit.ts";
import { releaseNotes } from "../../../scripts/release-plan.ts";

/** A changelog entry of about `size` characters: a lead line, then indented lines. */
function entry(i: number, size: number, fence = false): string {
  const lines = [`- Change ${i}: a lead line that says what changed.`];
  if (fence) lines.push("", "  ```ts", "  const x = 1;");
  while (lines.join("\n").length < size) lines.push(`  - Detail ${lines.length} of change ${i}.`);
  if (fence) lines.push("  ```");
  return lines.join("\n");
}

const changelog = (version: string, entries: readonly string[]) =>
  [`# @cloudhal/x`, "", `## ${version}`, "", "### Patch Changes", "", ...entries].join("\n\n");

describe("release notes under GitHub's limit (#663)", () => {
  it("leaves notes that fit as they are", () => {
    const entries = [entry(1, 500), entry(2, 800)];
    expect(fitEntries(entries, 10_000)).toEqual({ entries, shortened: 0, dropped: 0 });
    const notes = releaseNotes([changelog("1.0.0", entries)], "1.0.0");
    expect(notes).not.toContain("shortened");
    expect(notes).toContain(entries[1]);
  });

  it("fits a 0.14.0-sized release by shortening the longest entries first", () => {
    // 109 entries, about 126k characters: over the limit, as 0.14.0 was.
    const entries = Array.from({ length: 109 }, (_, i) =>
      entry(i, i % 4 === 0 ? 3000 : 800, i % 9 === 0),
    );
    expect(joinedLength(entries)).toBeGreaterThan(125_000);
    const notes = releaseNotes([changelog("0.14.0", entries)], "0.14.0");
    expect(notes.length).toBeLessThanOrEqual(RELEASE_NOTES_MAX);
    expect(notes).toContain("Some entries are shortened");
    // Short entries are whole; every change is still listed; fences stay closed.
    expect(notes).toContain(entries[1]);
    for (let i = 0; i < 109; i++) expect(notes).toContain(`- Change ${i}: a lead line`);
    expect(notes.split("```").length % 2).toBe(1);
    expect(notes).toContain("npx @cloudhal/cli@0.14.0 upgrade");
  });

  it("cuts at a line boundary, outside a code fence, and marks the cut", () => {
    const e = entry(7, 2000, true);
    const cut = cutEntry(e, 60);
    expect(cut.endsWith(CUT_MARK)).toBe(true);
    const kept = cut.slice(0, -CUT_MARK.length);
    expect(e.startsWith(kept)).toBe(true);
    expect(kept.split("```").length % 2).toBe(1);
    expect(cutEntry(e, e.length)).toBe(e);
  });

  it("drops the last entries, and counts them, when even short entries do not fit", () => {
    const entries = Array.from({ length: 400 }, (_, i) => entry(i, 1000));
    const fit = fitEntries(entries, 50_000);
    expect(joinedLength(fit.entries)).toBeLessThanOrEqual(50_000);
    expect(fit.dropped).toBeGreaterThan(0);
    expect(fit.entries.at(-1)).toBe(
      `- …and ${fit.dropped} more changes; the packages' \`CHANGELOG.md\` files list them.`,
    );
    expect(fit.entries.length - 1 + fit.dropped).toBe(400);
  });
});
