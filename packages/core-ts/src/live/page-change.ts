/**
 * A planned page write's structure (RFC-0058 §6's *restructure*), read from the page's top-level
 * sections before and after it rather than from the operations: whatever the JSON Patch said, this
 * is what it does. Pure.
 */
import { canonicalJson } from "../hash.ts";
import type { PageChange } from "./landing.ts";

interface Section {
  id: string;
}

/** Indexes (into `b`) of the longest common subsequence of two id lists. */
function commonOrder(a: readonly string[], b: readonly string[]): Set<string> {
  const n = a.length;
  const m = b.length;
  // Pages hold at most a few hundred sections: the quadratic table is small.
  const len: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      (len[i] as number[])[j] =
        a[i] === b[j]
          ? ((len[i + 1] as number[])[j + 1] as number) + 1
          : Math.max((len[i + 1] as number[])[j] as number, (len[i] as number[])[j + 1] as number);
  const kept = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      kept.add(a[i] as string);
      i++;
      j++;
    } else if (((len[i + 1] as number[])[j] as number) >= ((len[i] as number[])[j + 1] as number))
      i++;
    else j++;
  }
  return kept;
}

export interface SectionChanges {
  /** Sections the write removes. */
  removed: string[];
  /** Sections it keeps but moves (out of their order relative to the others). */
  moved: string[];
  /** Sections it keeps in place and changes. */
  replaced: string[];
  /** Sections it adds. */
  added: string[];
}

/** What a write does to a page's top-level sections. */
export function sectionChanges(
  before: readonly Section[],
  after: readonly Section[],
): SectionChanges {
  const was = new Map(before.map((s) => [s.id, s]));
  const now = new Map(after.map((s) => [s.id, s]));
  const removed = before.filter((s) => !now.has(s.id)).map((s) => s.id);
  const added = after.filter((s) => !was.has(s.id)).map((s) => s.id);
  const keptBefore = before.filter((s) => now.has(s.id)).map((s) => s.id);
  const keptAfter = after.filter((s) => was.has(s.id)).map((s) => s.id);
  const inOrder = commonOrder(keptBefore, keptAfter);
  const moved = keptBefore.filter((id) => !inOrder.has(id));
  const replaced = keptBefore.filter(
    (id) => inOrder.has(id) && canonicalJson(was.get(id)) !== canonicalJson(now.get(id)),
  );
  return { removed, moved, replaced, added };
}

/** §6's `PageChange` for a planned write. */
export function pageChangeOf(
  before: readonly Section[],
  after: readonly Section[],
  context: { touchedByOthers: readonly string[]; buildsPage?: boolean },
): PageChange {
  const c = sectionChanges(before, after);
  return {
    removedOrMoved: [...c.removed, ...c.moved],
    touchedByOthers: context.touchedByOthers,
    replaced: c.replaced.length,
    sections: before.length,
    ...(context.buildsPage ? { buildsPage: true } : {}),
  };
}
