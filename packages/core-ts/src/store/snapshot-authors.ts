/** Who wrote what a snapshot records (RFC-0059, amendment A3, #942), from the marks it read. */
import type { Actor, NodeRef } from "@cloudhal/core-contracts";
import type { ChangeAuthors } from "../node-history.ts";
import { WHOLE_SITE } from "../node-marks.ts";
import type { Version } from "./snapshot-retry.ts";
import type { MarkRow } from "./snapshot-rows.ts";

/** Named for a change that no mark and no history row explains (an older build's write). */
export const UNKNOWN_WRITER: Actor = {
  kind: "system",
  id: "sys_unknownwriter",
  name: "Unknown writer",
};

/**
 * The author of each version `nodes` hold that a mark names: a mark of another version is someone
 * else's change. `*` stands for an import (its actor wrote every node), or names nobody.
 */
export function changeAuthors(
  marks: readonly MarkRow[],
  nodes: readonly Pick<NodeRef, "id" | "hash">[],
): ChangeAuthors {
  const byNode = new Map<string, string | null>();
  let unknown = UNKNOWN_WRITER;
  if (marks.length === 0) return { byNode, unknown };
  const held = new Map(nodes.map((n) => [n.id, n.hash]));
  for (const m of marks)
    if (m.id === WHOLE_SITE) unknown = m.actor ? (JSON.parse(m.actor) as Actor) : unknown;
    else if (m.hash === (held.get(m.id) ?? "")) byNode.set(m.id, m.actor);
  return { byNode, unknown };
}

/** The marked versions `actor` wrote. One without a writer counts: it may be the caller's. */
export function ownVersions(marks: readonly MarkRow[], actor: Actor): Version[] {
  const mine = (text: string | null) => {
    if (text === null) return true;
    const by = JSON.parse(text) as Actor;
    return by.kind === actor.kind && by.id === actor.id;
  };
  return marks
    .filter((m) => m.id !== WHOLE_SITE && mine(m.actor))
    .map(({ id, hash }) => ({ id, hash }));
}
