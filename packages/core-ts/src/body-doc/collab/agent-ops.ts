/**
 * Agents' `edit_body` on a live body (RFC-0058 §4 "Agents"): the MCP server sends the ops to the
 * room, which turns them into steps over the smallest changed range of each block they touch
 * (`replaceBlockSteps`), not whole-node replaces, so people typing in the same block keep their
 * steps. `ifHash` is checked against the room's current block hashes: the SHA-256 of each block's
 * markdown as a checkpoint now would write it (`BodyAuthority.blockTexts`), which is the store's
 * hash for every block the room has not changed. The ops are the expanded ones
 * (`expandBlockOps` turns `insertBlock`/`setProps` into these first). Agents keep their
 * whole-block granularity; only people type character by character.
 *
 * Blocks are named as agents read them (`agentBlocks`, phase D4): a block's stored id, or, for a
 * block the room has not named yet (people made it since the last checkpoint, or it is the second
 * copy of a split block), the virtual id `get_body` gives a block of an unindexed body
 * (`virtualIds` over the hashes of the non-empty blocks). A batch that names such a block gives it
 * that id first (an attribute step), so the id holds from then on; blocks an agent inserts get ids
 * of their own when the caller hands out ids (`newId`).
 */
import type { JSONContent } from "@tiptap/core";
import { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";
import { virtualIds } from "../../body-index.ts";
import { type BodyOp, opTargets } from "../../body-ops.ts";
import { sha256Hex } from "../../hash.ts";
import { replaceBlockSteps } from "../blocks.ts";
import { bodyCodec, type MarkdownCodec } from "../codec.ts";
import { splitMarkdown } from "../merge.ts";
import type { BodyAuthority, StepBatch } from "./authority.ts";

/** Why ops cannot become steps: `edit_body`'s codes (`BodyOpError`). */
export class BodyStepError extends Error {
  readonly code: "not_found" | "conflict" | "invalid";
  /** Index of the op that failed. */
  readonly op: number | undefined;
  constructor(code: BodyStepError["code"], message: string, op?: number) {
    super(message);
    this.code = code;
    this.op = op;
  }
}

export interface BodyOpInput {
  /** The room's document. */
  doc: PMNode;
  /** Each top-level block's markdown as a checkpoint would write it (`blockTexts()`). */
  texts: readonly string[];
  ops: readonly BodyOp[];
  codec?: MarkdownCodec;
  /** Ids for the blocks the ops insert (none: they stay unnamed until a checkpoint). */
  newId?: () => string;
}

/** Each top-level block of a live body as agents name and hash it (see the module comment). */
export interface AgentBlocks {
  /** The block's id (as a checkpoint would store it), or `undefined` for an empty block. */
  ids: (string | undefined)[];
  /** SHA-256 of each block's markdown (`texts`): what `ifHash` is checked against. */
  hashes: string[];
}

/** The ids and hashes of `doc`'s top-level blocks, `texts` their markdown (`blockTexts()`). */
export async function agentBlocks(doc: PMNode, texts: readonly string[]): Promise<AgentBlocks> {
  const hashes = await Promise.all(texts.map((t) => sha256Hex(t)));
  const written = hashes.filter((_, i) => texts[i] !== "");
  const virtual = virtualIds(written).map((b) => b.id);
  const seen = new Set<string>();
  const ids: (string | undefined)[] = [];
  let k = 0;
  doc.forEach((node, _, i) => {
    if (texts[i] === "") {
      ids.push(undefined);
      return;
    }
    const raw: unknown = node.attrs.blockId;
    const own = typeof raw === "string" && !seen.has(raw) ? raw : undefined;
    if (own) seen.add(own);
    ids.push(own ?? virtual[k]);
    k++;
  });
  return { ids, hashes };
}

/**
 * Attribute steps giving the blocks `targets` name (as `agentBlocks` names them) those ids, with
 * no other change: what a room commits before a checkpoint, so a proposal naming a block people
 * made since the last one finds it in the store (D4).
 */
export async function agentNameSteps(
  doc: PMNode,
  texts: readonly string[],
  targets: readonly string[],
): Promise<Step[]> {
  const { ids } = await agentBlocks(doc, texts);
  const indexOf = new Map<string, number>();
  ids.forEach((id, i) => {
    if (id !== undefined) indexOf.set(id, i);
  });
  const writer = new OpWriter(doc, bodyCodec());
  writer.name(new Set(targets), indexOf);
  return writer.tr.steps;
}

/** Steps for `ops` on `doc`, after their `ifHash` checks against the blocks as they are now. */
export async function bodyOpSteps(input: BodyOpInput): Promise<Step[]> {
  const { doc, texts, ops } = input;
  if (ops.length === 0) throw new BodyStepError("invalid", "no operations");
  const { ids, hashes } = await agentBlocks(doc, texts);
  const indexOf = new Map<string, number>();
  ids.forEach((id, i) => {
    if (id !== undefined) indexOf.set(id, i);
  });
  for (const [n, op] of ops.entries()) {
    if (op.op === "insert" || op.ifHash === undefined) continue;
    const i = indexOf.get(op.block);
    if (i === undefined) throw new BodyStepError("not_found", `block ${op.block} not found`, n);
    if (hashes[i] !== op.ifHash)
      throw new BodyStepError("conflict", `block ${op.block} changed since you read it`, n);
  }
  const writer = new OpWriter(doc, input.codec ?? bodyCodec(), input.newId);
  for (const [id, i] of indexOf) writer.current.set(id, texts[i] ?? "");
  writer.name(new Set(ops.flatMap(opTargets)), indexOf);
  for (const [n, op] of ops.entries()) {
    const apply = OPS[op.op] as ((w: OpWriter, op: BodyOp, n: number) => void) | undefined;
    if (!apply) throw new BodyStepError("invalid", `unknown op ${(op as { op: string }).op}`, n);
    apply(writer, op, n);
  }
  return writer.tr.steps;
}

/** The ops applied one after another to one transform, blocks found by id as they move. */
class OpWriter {
  readonly tr: Transform;
  readonly #codec: MarkdownCodec;
  /** Each block's markdown as the ops so far left it. */
  readonly current = new Map<string, string>();
  readonly #newId: (() => string) | undefined;

  constructor(doc: PMNode, codec: MarkdownCodec, newId?: () => string) {
    this.tr = new Transform(doc);
    this.#codec = codec;
    this.#newId = newId;
  }

  /**
   * The blocks the ops name carry the id the agent read: a block with none of its own gets it, and
   * an empty block before it that carries it loses it (as `nameSteps` does), so `find` meets it.
   */
  name(targets: ReadonlySet<string>, indexOf: ReadonlyMap<string, number>): void {
    for (const id of targets) {
      const i = indexOf.get(id);
      if (i === undefined) continue;
      let pos = 0;
      for (let j = 0; j < i; j++) {
        const node = this.tr.doc.child(j);
        if (node.attrs.blockId === id) this.tr.setNodeAttribute(pos, "blockId", null);
        pos += node.nodeSize;
      }
      if (this.tr.doc.child(i).attrs.blockId !== id) this.tr.setNodeAttribute(pos, "blockId", id);
    }
  }

  /** Inserted blocks, each with a new id when the caller hands them out. */
  inserted(markdown: string): PMNode[] {
    const nodes = this.nodesOf(markdown);
    const newId = this.#newId;
    if (!newId) return nodes;
    return nodes.map((n) => n.type.create({ ...n.attrs, blockId: newId() }, n.content, n.marks));
  }

  nodesOf(markdown: string): PMNode[] {
    const schema = this.tr.doc.type.schema;
    return (this.#codec.load(markdown).doc.content ?? []).map((json: JSONContent) =>
      PMNode.fromJSON(schema, { ...json, attrs: { ...json.attrs, blockId: null } }),
    );
  }

  find(id: string, n: number): { index: number; pos: number; end: number; node: PMNode } {
    let pos = 0;
    for (let i = 0; i < this.tr.doc.childCount; i++) {
      const node = this.tr.doc.child(i);
      if (node.attrs.blockId === id) return { index: i, pos, end: pos + node.nodeSize, node };
      pos += node.nodeSize;
    }
    throw new BodyStepError("not_found", `block ${id} not found`, n);
  }

  /** Where blocks go after `id` (null: at the start). */
  after(id: string | null, n: number): number {
    return id === null ? 0 : this.find(id, n).end;
  }

  text(id: string, n: number): string {
    return this.current.get(id) ?? this.#codec.block(this.find(id, n).node.toJSON());
  }

  /** Block `id` becomes `markdown` (exactly one block), over the smallest range that differs. */
  replace(id: string, markdown: string, n: number): void {
    const units = splitMarkdown(markdown).units.length;
    if (units !== 1)
      throw new BodyStepError(
        "invalid",
        `the markdown must be exactly one block (it is ${units}); use insert for more`,
        n,
      );
    const parsed = this.nodesOf(markdown)[0] as PMNode;
    const next = parsed.type.create({ ...parsed.attrs, blockId: id }, parsed.content, parsed.marks);
    const at = this.find(id, n);
    for (const step of replaceBlockSteps(this.tr.doc, at.index, next)) this.tr.step(step);
    this.current.set(id, markdown.trimEnd());
  }
}

const OPS: {
  [K in BodyOp["op"]]: (w: OpWriter, op: Extract<BodyOp, { op: K }>, n: number) => void;
} = {
  replace: (w, op, n) => w.replace(op.block, op.markdown, n),
  replaceText: (w, op, n) => {
    if (!op.find) throw new BodyStepError("invalid", "find must not be empty", n);
    const text = w.text(op.block, n);
    const count = text.split(op.find).length - 1;
    if (count !== 1)
      throw new BodyStepError(
        "invalid",
        `find occurs ${count} times in block ${op.block}; it must occur exactly once`,
        n,
      );
    w.replace(
      op.block,
      text.replace(op.find, () => op.replace),
      n,
    );
  },
  insert: (w, op, n) => {
    const nodes = w.inserted(op.markdown);
    if (splitMarkdown(op.markdown).units.length === 0 || nodes.length === 0)
      throw new BodyStepError("invalid", "nothing to insert", n);
    w.tr.insert(w.after(op.after, n), Fragment.from(nodes));
  },
  move: (w, op, n) => {
    if (op.after === op.block)
      throw new BodyStepError("invalid", "a block cannot follow itself", n);
    const at = w.find(op.block, n);
    w.tr.delete(at.pos, at.end);
    w.tr.insert(w.after(op.after, n), at.node);
  },
  delete: (w, op, n) => {
    const at = w.find(op.block, n);
    w.tr.delete(at.pos, at.end);
  },
};

/**
 * An agent's call as a batch for `authority.receive` under the agent's actor (so the policy and
 * the checks run as for a person's batch). Made on the version it was read at: if others commit
 * while the hashes are computed, the room rebases it like any stale batch.
 */
export async function agentBatch(
  authority: BodyAuthority,
  ops: readonly BodyOp[],
  ids: { clientId: string; batchId: string },
): Promise<StepBatch> {
  const version = authority.version;
  const doc = authority.doc;
  const texts = authority.blockTexts();
  const steps = await bodyOpSteps({ doc, texts, ops, codec: authority.codec });
  return { version, steps: steps.map((s) => s.toJSON()), ...ids };
}
