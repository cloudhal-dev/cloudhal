/**
 * Follow (RFC-0058 §8, phase E2): where in the article editor an agent works, so pressing its chip
 * scrolls there. Pure; `components/live/useFollow.ts` reads the editor's shape and acts on it.
 *
 * The target, in this order:
 * 1. the block the agent's presence names (`at.block`);
 * 2. the first block in the agent's claims (`scope[].block`);
 * 3. the block the agent changed last (`entry.body.blocks[].by` and `at`);
 * 4. the field its presence names (`at.field`).
 *
 * A block is found by its id while the body is live (the editor's top-level nodes carry their
 * stored `blockId`), else by its place, and only when the stored index and the editor hold as many
 * top-level blocks (below `bodies` the editor's nodes carry no ids). Markdown mode shows no rich
 * blocks, so there only a field is a target. A step whose block cannot be found gives way to the
 * next. People are never followed.
 */
import type { BodyBlock, LiveClaim, LivePresence } from "@cloudhal/core-contracts";

/** Where to go: a top-level block of the body (by id, place or both) or a field. */
export interface FollowTarget {
  blockId?: string;
  index?: number;
  field?: string;
}

/** The body editor as it is on screen: its mode and how many top-level blocks it shows. */
export interface EditorShape {
  mode: "rich" | "markdown";
  blocks: number;
}

export interface FollowInput {
  /** The room's presence entries. */
  presence: readonly LivePresence[];
  /** The room's claims (empty below `coordination`). */
  claims: readonly LiveClaim[];
  /** The entry's stored block index (`entry.body.blocks`), absent when not indexed. */
  blocks: readonly BodyBlock[] | undefined;
  /** The body's editor, or `undefined` while there is none (loading, or not a markdown body). */
  editor: EditorShape | undefined;
  /** The body edits through the room (`bodies`): the editor's blocks carry their ids. */
  live: boolean;
  /** Whether a field is on screen to scroll to (default: every field is). */
  hasField?: (field: string) => boolean;
}

/** People are never followed; agents (and automations' agents, `system`) are. */
const followable = (p: LivePresence) => p.actor.kind !== "human";

/** The agent's presence entries (none for a person, or for someone gone). */
export const entriesOf = (actorId: string, presence: readonly LivePresence[]) =>
  presence.filter((p) => p.actor.id === actorId && followable(p));

/** The block ids the agent may be in, in the order of the rules (1–3), without repeats. */
export function blockCandidates(actorId: string, input: FollowInput): string[] {
  const out: string[] = [];
  const add = (id: string | undefined) => {
    if (id !== undefined && !out.includes(id)) out.push(id);
  };
  // Only an agent the room shows is followed (never a person, never someone gone).
  const entries = entriesOf(actorId, input.presence);
  if (entries.length === 0) return out;
  for (const p of entries) add(p.at.block);
  for (const claim of input.claims) {
    if (claim.actor.id !== actorId || claim.actor.kind === "human") continue;
    for (const at of claim.scope) add(at.block);
  }
  for (const id of stampedBy(actorId, input.blocks)) add(id);
  return out;
}

/** The agent's stamped blocks, the latest change first (an undated one after every dated one). */
export function stampedBy(actorId: string, blocks: readonly BodyBlock[] | undefined): string[] {
  const mine = (blocks ?? [])
    .map((b, i) => ({ id: b.id, by: b.by, time: b.at ? Date.parse(b.at) : Number.NaN, i }))
    .filter((b) => b.by?.id === actorId && b.by.kind !== "human");
  mine.sort((a, b) => {
    const ta = Number.isNaN(a.time) ? -Infinity : a.time;
    const tb = Number.isNaN(b.time) ? -Infinity : b.time;
    // Same time: the later block in the body (its last change reached further).
    return tb - ta || b.i - a.i;
  });
  return mine.map((b) => b.id);
}

/**
 * How the editor finds block `id` of the stored index `blocks`, or `undefined` when it cannot (the
 * page editor asks it once per rich-text section, phase E3).
 */
export function placeOf(
  id: string,
  input: Pick<FollowInput, "blocks" | "editor" | "live">,
): FollowTarget | undefined {
  const { editor, blocks } = input;
  if (!editor || editor.mode !== "rich") return undefined;
  const index = blocks?.findIndex((b) => b.id === id) ?? -1;
  const counted = blocks !== undefined && blocks.length === editor.blocks && index >= 0;
  if (input.live) return { blockId: id, ...(counted ? { index } : {}) };
  return counted ? { index } : undefined;
}

/** Where pressing the agent's chip goes, or `undefined` when there is nowhere to go. */
export function followTarget(actorId: string, input: FollowInput): FollowTarget | undefined {
  for (const id of blockCandidates(actorId, input)) {
    const target = placeOf(id, input);
    if (target) return target;
  }
  const hasField = input.hasField ?? (() => true);
  for (const p of entriesOf(actorId, input.presence)) {
    const field = p.at.field;
    if (field !== undefined && hasField(field)) return { field };
  }
  return undefined;
}

/**
 * Why an agent cannot be followed: `markdown` when it is in a block the Markdown mode cannot show
 * (rich text would find it), else `none`.
 */
export function noFollowReason(actorId: string, input: FollowInput): "markdown" | "none" {
  if (input.editor?.mode !== "markdown") return "none";
  // In Markdown mode the rich blocks are not counted, so a stored block counts as found.
  const found = blockCandidates(actorId, input).some(
    (id) => input.live || input.blocks?.some((b) => b.id === id),
  );
  return found ? "markdown" : "none";
}
