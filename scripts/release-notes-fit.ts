/**
 * Keeps release notes inside GitHub's limit on a release body (#663). GitHub refuses a body over
 * 125,000 characters with HTTP 422, which stopped 0.14.0's publish job at `create-draft`; its notes
 * were 125,903 characters, from 109 changelog entries.
 *
 * When the entries do not fit, the longest ones are cut first: every entry is capped at the
 * largest length that fits, cut at a line boundary, never inside a code fence, and marked. If even
 * entries of `MIN_ENTRY` characters do not fit, the last entries are dropped and counted.
 */

/** GitHub's limit is 125,000 characters; the margin covers the title and later edits. */
export const RELEASE_NOTES_MAX = 120_000;

/** No entry is cut shorter than this; past it, entries are dropped instead. */
const MIN_ENTRY = 400;

const FENCE = "```";

export const CUT_MARK =
  "\n  \n  _(Shortened to fit GitHub's release-note limit; the package's `CHANGELOG.md` has the full entry.)_";

export interface FittedEntries {
  readonly entries: readonly string[];
  /** Entries that were cut. */
  readonly shortened: number;
  /** Entries left out at the end. */
  readonly dropped: number;
}

/** The size of `entries` joined by newlines. */
export function joinedLength(entries: readonly string[]): number {
  let n = Math.max(entries.length - 1, 0);
  for (const e of entries) n += e.length;
  return n;
}

/** `entry` cut to about `cap` characters at a line boundary, outside any code fence, and marked. */
export function cutEntry(entry: string, cap: number): string {
  if (entry.length <= cap) return entry;
  let keep = entry.slice(0, cap);
  const nl = keep.lastIndexOf("\n");
  if (nl > 0) keep = keep.slice(0, nl);
  if (keep.split(FENCE).length % 2 === 0) keep = keep.slice(0, keep.lastIndexOf(FENCE));
  return `${keep.trimEnd()}${CUT_MARK}`;
}

const capAll = (entries: readonly string[], cap: number) => entries.map((e) => cutEntry(e, cap));

/** `entries` as they are when they fit in `budget` characters, else shortened as above. */
export function fitEntries(entries: readonly string[], budget: number): FittedEntries {
  if (joinedLength(entries) <= budget) return { entries, shortened: 0, dropped: 0 };
  const longest = entries.reduce((m, e) => Math.max(m, e.length), 0);
  // The largest cap that fits: the joined length only grows with the cap.
  let lo = MIN_ENTRY;
  let hi = longest;
  if (joinedLength(capAll(entries, lo)) <= budget) {
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (joinedLength(capAll(entries, mid)) <= budget) lo = mid;
      else hi = mid - 1;
    }
    const fitted = capAll(entries, lo);
    return {
      entries: fitted,
      shortened: fitted.filter((e, i) => e !== entries[i]).length,
      dropped: 0,
    };
  }
  const capped = capAll(entries, MIN_ENTRY);
  const kept: string[] = [];
  for (const e of capped) {
    // Room for the line that counts the dropped entries.
    if (joinedLength([...kept, e]) + 120 > budget) break;
    kept.push(e);
  }
  const dropped = entries.length - kept.length;
  kept.push(
    `- …and ${dropped} more ${dropped === 1 ? "change" : "changes"}; the packages' \`CHANGELOG.md\` files list them.`,
  );
  return {
    entries: kept,
    shortened: kept.filter((e, i) => i < kept.length - 1 && e !== entries[i]).length,
    dropped,
  };
}
