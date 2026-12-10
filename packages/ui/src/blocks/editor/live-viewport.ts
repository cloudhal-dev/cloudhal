/**
 * Which top-level blocks of a live body the person can see (RFC-0058 §8, phase D6), as the room's
 * `presence.viewport` names them: by stored block id, from the first to the last. The room then
 * sends this person full carets only in those blocks and the ten nearest.
 *
 * A block typed since the last checkpoint has no id yet: the range then grows to the nearest
 * block with one outside it (the contract's rule: a few carets more, never fewer). With no id
 * before the visible part, it starts at the body's first id; with none at all, there is no
 * viewport and the room sends every caret.
 */

/** The visible blocks, as `presence.viewport` carries them. */
export interface BlockViewport {
  from: string;
  to: string;
}

/** A block's place on screen (a `DOMRect`'s two edges). */
export interface BlockRect {
  top: number;
  bottom: number;
}

/**
 * The first and last block on screen (`[0, height)` in the window's coordinates), found by binary
 * search over blocks in document order; `undefined` when none is, or nothing is laid out (a hidden
 * editor measures zero everywhere).
 */
export function visibleBlocks(
  count: number,
  rectOf: (index: number) => BlockRect | undefined,
  height: number,
): [number, number] | undefined {
  if (count === 0 || height <= 0) return undefined;
  const edge = (i: number) => rectOf(i) ?? { top: 0, bottom: 0 };
  const first = edge(0);
  const last = edge(count - 1);
  if (first.top === 0 && first.bottom === 0 && last.top === 0 && last.bottom === 0)
    return undefined;
  // The first block whose bottom is below the top of the screen.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (edge(mid).bottom > 0) hi = mid;
    else lo = mid + 1;
  }
  const start = lo;
  // The last block whose top is above the bottom of the screen.
  lo = -1;
  hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (edge(mid).top < height) lo = mid;
    else hi = mid - 1;
  }
  const end = lo;
  return start <= end && start < count ? [start, end] : undefined;
}

/** The visible range as ids, grown outward to the nearest blocks that have one. */
export function viewportIds(
  ids: readonly (string | null)[],
  [start, end]: [number, number],
): BlockViewport | undefined {
  let from: string | undefined;
  for (let i = start; i >= 0 && from === undefined; i--) from = ids[i] ?? undefined;
  for (let i = start + 1; i < ids.length && from === undefined; i++) from = ids[i] ?? undefined;
  let to: string | undefined;
  for (let i = end; i < ids.length && to === undefined; i++) to = ids[i] ?? undefined;
  for (let i = end - 1; i >= 0 && to === undefined; i--) to = ids[i] ?? undefined;
  return from !== undefined && to !== undefined ? { from, to } : undefined;
}

/** The viewport of blocks `ids` measured by `rectOf` on a screen `height` px tall. */
export function viewportOf(
  ids: readonly (string | null)[],
  rectOf: (index: number) => BlockRect | undefined,
  height: number,
): BlockViewport | undefined {
  const seen = visibleBlocks(ids.length, rectOf, height);
  return seen ? viewportIds(ids, seen) : undefined;
}
