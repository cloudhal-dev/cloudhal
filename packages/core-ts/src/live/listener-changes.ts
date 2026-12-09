/**
 * What a listening agent hears of the document (RFC-0058 §5, §6a.6): never the values or bodies,
 * only where it changed. A `changed` frame (a write that did not go through the room) is relayed
 * as it is; people's and agents' changes in the room (`fieldDelta`, `pagePatched`) are summed up
 * as `changed` frames with their locators: a field by `field`, a page's section or component by
 * `pointer` (`/sections/<i>[/components/<j>]`, as the patch addressed it). Their `via` is
 * `studio` for a person and `mcp` for an agent; a `fieldDelta`'s `rev` is the room's.
 *
 * The listener then keeps the locators in its scopes (`ListenerView.route`), and the blocks
 * outside them go in its next digest. Pure.
 */
import type {
  LiveActor,
  LiveChangedFrame,
  LiveFieldDeltaFrame,
  LiveFrame,
  LiveLocator,
  LivePagePatchedFrame,
  LiveWriteVia,
} from "@cloudhal/core-contracts";
import { FRAME_ITEMS } from "./limits.ts";
import { nonEmpty } from "./notices.ts";

/** The room's node and its stored `rev`, for the summaries. */
export interface ListenedNode {
  readonly siteId: string;
  readonly node: LiveLocator["node"];
  readonly rev: number;
}

/** How a change in the room was made, as `changed.via` says it. */
export const viaOf = (actor: LiveActor): LiveWriteVia =>
  actor.kind === "human" ? "studio" : "mcp";

const at = (node: ListenedNode): Pick<LiveLocator, "siteId" | "node"> => ({
  siteId: node.siteId,
  node: { kind: node.node.kind, id: node.node.id },
});

function changedFrame(
  input: { seq: number; rev: number; actor: LiveActor },
  changed: readonly LiveLocator[],
  node: ListenedNode,
): LiveChangedFrame {
  const list = changed.length > 0 && changed.length <= FRAME_ITEMS ? changed : [at(node)];
  return {
    schemaVersion: 1,
    kind: "changed",
    seq: input.seq,
    rev: input.rev,
    changed: nonEmpty([...list]),
    actor: input.actor,
    via: viaOf(input.actor),
  };
}

/** A `fieldDelta`, one `changed` per actor (in the order they first appear). */
function fieldSummaries(frame: LiveFieldDeltaFrame, node: ListenedNode): LiveChangedFrame[] {
  const byActor = new Map<string, { actor: LiveActor; fields: LiveLocator[] }>();
  for (const change of frame.fields) {
    const entry = byActor.get(change.actor.id) ?? { actor: change.actor, fields: [] };
    entry.fields.push({ ...at(node), field: change.field });
    byActor.set(change.actor.id, entry);
  }
  return [...byActor.values()].map(({ actor, fields }) =>
    changedFrame({ seq: frame.seq, rev: node.rev, actor }, fields, node),
  );
}

/** A patch op's place: the section or component it is in, a page field, or the page. */
function placeOf(path: string): Pick<LiveLocator, "field" | "pointer"> | undefined {
  const segments = path.split("/").slice(1);
  const [head, index, sub, item] = segments;
  if (head === "sections" && index !== undefined && index !== "-") {
    if (sub === "components" && item !== undefined && item !== "-")
      return { pointer: `/sections/${index}/components/${item}` };
    return { pointer: `/sections/${index}` };
  }
  if (head === "title") return { field: "title" };
  if (head === "seo" && index !== undefined) return { field: `seo.${index}` };
  return undefined;
}

/** A `pagePatched`, as one `changed` for its actor at the draft's `rev`. */
function patchSummary(frame: LivePagePatchedFrame, node: ListenedNode): LiveChangedFrame {
  const seen = new Set<string>();
  const changed: LiveLocator[] = [];
  for (const op of frame.ops) {
    const place = placeOf(op.path);
    if (!place) return changedFrame(frame, [], node);
    const key = `${place.field ?? ""} ${place.pointer ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    changed.push({ ...at(node), ...place });
  }
  return changedFrame(frame, changed, node);
}

/**
 * A batch of people's frames as listeners route it, in order: a document change (`fieldDelta`,
 * `pagePatched`) becomes its summary, except one by an actor a `changed` of the batch already
 * told of (the outside write the room folded in); without `node` it is dropped. Other frames,
 * the room's own `changed` among them, stay.
 */
export function listenedFrames(
  frames: readonly LiveFrame[],
  node: ListenedNode | undefined,
): LiveFrame[] {
  const told = new Set<string>();
  for (const frame of frames) if (frame.kind === "changed") told.add(frame.actor.id);
  const out: LiveFrame[] = [];
  for (const frame of frames) {
    if (frame.kind === "fieldDelta") {
      if (node) out.push(...fieldSummaries(frame, node).filter((f) => !told.has(f.actor.id)));
    } else if (frame.kind === "pagePatched") {
      if (node && !told.has(frame.actor.id)) out.push(patchSummary(frame, node));
    } else out.push(frame);
  }
  return out;
}
