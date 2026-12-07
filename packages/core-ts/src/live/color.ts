/**
 * An actor's colour in live presence (RFC-0058 §1, §8): fixed per actor id, so an agent keeps its
 * colour on every node, in every room and after a reload. Picked from a small palette that reads
 * on light and dark backgrounds; never chosen by the actor.
 */

/** The palette, as the contract's `#rrggbb` (lower case). */
export const ACTOR_COLORS = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0891b2",
  "#dc2626",
  "#65a30d",
  "#c026d3",
  "#0d9488",
  "#ea580c",
  "#4f46e5",
] as const;

/** FNV-1a over UTF-16 code units: a stable spread, no digest needed. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The colour of the actor with this id. */
export function actorColor(id: string): string {
  return ACTOR_COLORS[fnv1a(id) % ACTOR_COLORS.length] as string;
}
