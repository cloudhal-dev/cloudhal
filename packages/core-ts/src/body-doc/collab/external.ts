/**
 * Writes from outside the room (RFC-0058 §5): a REST save, an import, `cloudhal push`. The room
 * reads the stored body that changed, takes the block diff from the body it last knew
 * (`bodyDiff`, RFC-0014 §5) and turns it into steps on top of its own document: a server-side
 * rebase. Blocks the write left alone keep whatever the room did to them since; changed blocks
 * become minimal-range steps (`replaceBlockSteps`), so people typing elsewhere in them keep their
 * steps. The steps are committed under the external actor, without the policy (the store's writer
 * checked the write) but with the schema, profile and size checks.
 *
 * A block the write changed or removed that the room also changed (or removed) since is a
 * conflict: the room normally writes its checkpoint first and the outside writer gets a 409 (§5).
 * If one slips past, the room keeps its version of that stretch (the run of changes between two
 * unchanged blocks), as it does for fields, and reports it.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";
import { type BlockChange, bodyDiff } from "../../body-blocks.ts";
import { replaceBlockSteps } from "../blocks.ts";
import { bodyCodec, type MarkdownCodec } from "../codec.ts";
import { splitMarkdown } from "../merge.ts";
import type { BatchAnswer, BodyAuthority } from "./authority.ts";

export interface ExternalWrite {
  /** The stored body the room last knew (its last checkpoint, or the body it loaded). */
  before: string;
  /** The stored body now. */
  after: string;
  /** The ids of `before`'s blocks, in order (the store's index), to find them in the room. */
  beforeIds?: readonly string[] | undefined;
  /** The ids of `after`'s blocks, in order, for the blocks the write adds or changes. */
  afterIds?: readonly string[] | undefined;
}

export interface ExternalSteps {
  steps: Step[];
  /**
   * Stored blocks the write changed or removed in a stretch the room changed too, kept as the room
   * has them: ids, or `#<index>` in `before` without them.
   */
  conflicts: string[];
}

export interface ExternalContext {
  codec?: MarkdownCodec;
  /** A block's markdown as the codec writes it (the authority's cache). */
  markdownOf?: (block: PMNode) => string;
  /** What the codec writes for each block of `before`, when known (the authority's base). */
  normalized?: readonly string[];
}

const trimmed = (markdown: string) => splitMarkdown(markdown).units.map((u) => u.raw.trimEnd());

/** Steps that bring the write's changes into `doc`, the room's document. */
export function externalSteps(
  doc: PMNode,
  write: ExternalWrite,
  context: ExternalContext = {},
): ExternalSteps {
  const codec = context.codec ?? bodyCodec();
  const written = context.markdownOf ?? ((node: PMNode) => codec.block(node.toJSON()).trimEnd());
  const before = trimmed(write.before);
  const after = trimmed(write.after);
  const nodeOf = (markdown: string, id: string | null): PMNode => {
    const json = (codec.load(markdown).doc.content ?? [])[0] as JSONContent;
    return PMNode.fromJSON(doc.type.schema, { ...json, attrs: { ...json.attrs, blockId: id } });
  };
  const normalized = context.normalized?.length === before.length ? context.normalized : undefined;
  const asStored = (i: number) => normalized?.[i] ?? written(nodeOf(before[i] as string, null));
  const room = locateBlocks(doc, before.length, {
    ids: write.beforeIds,
    text: asStored,
    written,
  });
  const tr = new Transform(doc);
  const conflicts: string[] = [];
  // New blocks go after the room's copy of the last stored block passed (or at the start), in
  // positions of `doc`, mapped through what the write already did.
  let anchor = 0;
  let bi = 0;
  let ai = 0;
  for (const gap of gaps(bodyDiff(write.before, write.after).blocks)) {
    if (gap.same) {
      const at = room[bi++];
      ai++;
      if (at) anchor = at.pos + doc.child(at.index).nodeSize;
      continue;
    }
    // Between two kept blocks: the stored blocks it replaces, and what it puts in their place.
    // bodyDiff pairs an edit as `changed` only when the words still look alike, so a rewrite is
    // `removed` + `added`: if the room changed (or removed) any block the gap replaces, the gap is
    // the room's, whole, so no block is kept twice.
    const olds = gap.changes.filter((c) => c.kind !== "added").map(() => bi++);
    const clash = olds.filter((i) => {
      const at = room[i];
      return !at || written(doc.child(at.index)) !== asStored(i);
    });
    if (clash.length) {
      conflicts.push(...olds.map((i) => write.beforeIds?.[i] ?? `#${i}`));
      ai += gap.changes.filter((c) => c.kind !== "removed").length;
      continue;
    }
    let o = 0;
    for (const change of gap.changes) {
      if (change.kind === "added") {
        const node = nodeOf(after[ai] as string, write.afterIds?.[ai] ?? null);
        tr.insert(tr.mapping.map(anchor, 1), node);
        ai++;
        continue;
      }
      const at = room[olds[o++] as number] as { index: number; pos: number };
      const node = doc.child(at.index);
      const start = tr.mapping.map(at.pos, 1);
      anchor = at.pos + node.nodeSize;
      if (change.kind === "removed") {
        tr.delete(start, tr.mapping.map(anchor, -1));
        anchor = at.pos;
        continue;
      }
      const id = write.afterIds?.[ai] ?? (node.attrs.blockId as string | null);
      const replacement = nodeOf(after[ai++] as string, id);
      const index = tr.doc.resolve(start).index(0);
      for (const step of replaceBlockSteps(tr.doc, index, replacement)) tr.step(step);
    }
  }
  return { steps: tr.steps, conflicts };
}

/** The diff as runs: each kept block alone, and each run of changes between two kept blocks. */
function gaps(blocks: readonly BlockChange[]): { same: boolean; changes: BlockChange[] }[] {
  const out: { same: boolean; changes: BlockChange[] }[] = [];
  for (const change of blocks) {
    const last = out.at(-1);
    if (change.kind === "same") out.push({ same: true, changes: [change] });
    else if (last && !last.same) last.changes.push(change);
    else out.push({ same: false, changes: [change] });
  }
  return out;
}

/**
 * Where each stored block is in the room's document: by id when the store's index gives one, else
 * by what the codec writes for it, in order (a forward search from the last match).
 */
function locateBlocks(
  doc: PMNode,
  count: number,
  by: {
    ids: readonly string[] | undefined;
    text: (i: number) => string;
    written: (node: PMNode) => string;
  },
): ({ index: number; pos: number } | undefined)[] {
  const starts: number[] = [];
  const byId = new Map<string, number>();
  let pos = 0;
  doc.forEach((node, _, k) => {
    starts.push(pos);
    pos += node.nodeSize;
    const id = node.attrs.blockId;
    if (typeof id === "string" && !byId.has(id)) byId.set(id, k);
  });
  const used = new Set<number>();
  let cursor = 0;
  const out: ({ index: number; pos: number } | undefined)[] = [];
  for (let i = 0; i < count; i++) {
    const id = by.ids?.[i];
    let found = id === undefined ? undefined : byId.get(id);
    if (id === undefined) {
      const text = by.text(i);
      for (let n = 0; n < doc.childCount && found === undefined; n++) {
        const k = (cursor + n) % doc.childCount;
        if (!used.has(k) && by.written(doc.child(k)) === text) found = k;
      }
    }
    if (found === undefined || used.has(found)) {
      out.push(undefined);
      continue;
    }
    used.add(found);
    cursor = found + 1;
    out.push({ index: found, pos: starts[found] as number });
  }
  return out;
}

/**
 * The write committed into the room under `actor` (everyone gets it as `bodySteps`, §5). `before`
 * defaults to the body the room last stored or loaded.
 */
export function receiveExternal(
  authority: BodyAuthority,
  write: Omit<ExternalWrite, "before"> & { before?: string },
  from: { actor?: Actor | undefined; clientId: string; batchId: string },
): { answer: BatchAnswer; conflicts: string[] } {
  const stored = authority.stored();
  const { steps, conflicts } = externalSteps(
    authority.doc,
    { ...write, before: write.before ?? stored.markdown },
    {
      codec: authority.codec,
      markdownOf: (block) => authority.markdownOf(block),
      ...(write.before === undefined ? { normalized: stored.normalized } : {}),
    },
  );
  const answer = authority.receive(
    {
      version: authority.version,
      steps: steps.map((s) => s.toJSON()),
      clientId: from.clientId,
      batchId: from.batchId,
    },
    { actor: from.actor, external: true },
  );
  return { answer, conflicts };
}
