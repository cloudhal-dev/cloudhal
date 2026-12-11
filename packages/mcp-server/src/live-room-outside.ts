/**
 * RFC-0058 §5 (#702): who made an outside write the room meets through its own refused
 * checkpoint, from the stored node itself. That happens when the store stopped waiting for the
 * room (`LIVE_OBSERVER_BUDGET_MS`) and the write committed first: the store's `nodeChanged`, with
 * the writer, is still behind the checkpoint in the room's queue, and the write's audit row is
 * written only after it. The node's row already says who: the store stamps every body block a
 * write changes with its writer (`by`, `via`, `at`, RFC-0014 §3), in the same write.
 *
 * - The writer is the newest stamp among the blocks the write changed (by id and hash: in the new
 *   node, not in the one the room last loaded or stored). A room's own checkpoint (`via: "live"`)
 *   is never taken for an outside writer.
 * - A write that changed no stamped block (a deletion, a field, a page's other sections) is the
 *   store's (`STORE_ACTOR`, `api`), as the store names a writer it was not told.
 *
 * Pure.
 */
import type { Actor, BodyBlock, ContentEntry, LiveWriteVia, Page } from "@cloudhal/core-contracts";
import { STORE_ACTOR } from "@cloudhal/core-ts";

/** The writer of an outside write, as a `changed` frame and the body's steps name it. */
export interface OutsideWriter {
  actor: Actor;
  via: LiveWriteVia;
}

/** The store's name for a writer it was not told. */
const STORE_WRITER: OutsideWriter = { actor: STORE_ACTOR, via: "api" };

/** The stamped body blocks of a node: an entry's body, a page's markdown sections. */
function blocksOf(node: Page | ContentEntry): readonly BodyBlock[] {
  if ("body" in node) return node.body.format === "markdown" ? (node.body.blocks ?? []) : [];
  return node.sections.flatMap((s) =>
    s.kind === "richText" && s.format === "markdown" ? (s.blocks ?? []) : [],
  );
}

const keyOf = (b: BodyBlock) => `${b.id}:${b.hash}`;

/** See the module comment. */
export function outsideWriter(
  before: Page | ContentEntry,
  after: Page | ContentEntry,
): OutsideWriter {
  const was = new Set(blocksOf(before).map(keyOf));
  let found: { writer: OutsideWriter; at: number } | undefined;
  for (const b of blocksOf(after)) {
    if (was.has(keyOf(b)) || !b.by || !b.via || b.via === "live") continue;
    const at = b.at ? Date.parse(b.at) : Number.NEGATIVE_INFINITY;
    if (!found || at > found.at) found = { writer: { actor: b.by, via: b.via }, at };
  }
  return found?.writer ?? STORE_WRITER;
}
