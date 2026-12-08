/**
 * RFC-0058 §4's rebase of a stale page patch. A `patch` names sections, components and children by
 * index in the draft its writer saw (`rev`); the room reads each index as the id it named there and
 * finds that id in its current draft, op by op, following both drafts' shapes through the batch.
 * So concurrent edits on different components commute, and a patch is never refused only for being
 * stale.
 *
 * Structure wins over content: an op that reaches *inside* a section or component which a patch
 * committed since `rev` removed or moved (a moved section, a component under a moved or removed
 * ancestor) is a conflict, reported with the writer's own pointer. An op on the moved thing itself
 * (replacing, moving or removing it, or setting its own props) follows it by id. Pure.
 */
import type { LiveIssue } from "@cloudhal/core-contracts";
import { pointerSegments } from "../surfaces/bindings/values.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";
import {
  ancestorsOf,
  applyToShape,
  componentKey,
  type PageShape,
  type SectionShape,
  type StructureChanges,
  sectionKey,
} from "./page-shape.ts";

/** Why an op lost to a committed structural change: its target or a parent of it was removed, or a parent moved. */
export type RebaseConflict = "removed" | "moved";

export interface RebaseInput {
  ops: readonly PatchOp[];
  /** The shape of the draft the writer saw. */
  theirs: PageShape;
  /** The shape of the room's current draft. */
  ours: PageShape;
  /** What patches committed since the writer's draft removed and moved. */
  changes: StructureChanges;
  /**
   * Indexes of ops left out (C3's per-component accept): each still moves the writer's draft on,
   * so later pointers are read where the writer wrote them, but it is not mapped, applied to the
   * room's draft or returned.
   */
  skip?: ReadonlySet<number>;
}

/** On failure, `failed` holds the indexes (into `ops`) of the ops in conflict. */
export type RebaseResult =
  | { ok: true; ops: PatchOp[] }
  | { ok: false; issues: LiveIssue[]; failed: number[] };

type Mapped = { pointer: string } | { conflict: RebaseConflict };

const INDEX = /^(?:0|[1-9][0-9]{0,8})$/;

const escapeSegment = (segment: string): string => segment.replace(/~/g, "~0").replace(/\//g, "~1");
const pointerOf = (segments: readonly string[]): string =>
  segments.map((s) => `/${escapeSegment(s)}`).join("");

/**
 * Where an insertion before index `i` of `theirs` goes in `ours`: before the same element, else
 * after the nearest earlier one still there, else first; past the end stays past the end.
 */
function insertAt(theirs: readonly string[], ours: readonly string[], i: number): number {
  if (i >= theirs.length) return ours.length;
  for (let p = i; p >= 0; p--) {
    const at = ours.indexOf(theirs[p] as string);
    if (at !== -1) return p === i ? at : at + 1;
  }
  return 0;
}

interface Walk {
  segments: string[];
  insert: boolean;
  changes: StructureChanges;
}

/** Maps `segments[at]`, an index into `theirs`, onto `ours`; `undefined` when there is nothing to map. */
function mapIndex(
  walk: Walk,
  at: number,
  theirs: readonly string[],
  ours: readonly string[],
): { index: number; id?: string } | { conflict: RebaseConflict } | undefined {
  const raw = walk.segments[at] as string;
  if (!INDEX.test(raw)) return undefined;
  const i = Number(raw);
  if (walk.insert && walk.segments.length === at + 1) return { index: insertAt(theirs, ours, i) };
  const id = theirs[i];
  if (id === undefined) return undefined;
  const index = ours.indexOf(id);
  return index === -1 ? { conflict: "removed" } : { index, id };
}

function mapComponent(walk: Walk, theirs: SectionShape, ours: SectionShape): Mapped | undefined {
  const s = walk.segments;
  if (s.length < 4 || s[2] !== "components") return undefined;
  const t = theirs.components ?? [];
  const o = ours.components ?? [];
  const m = mapIndex(
    walk,
    3,
    t.map((c) => c.id),
    o.map((c) => c.id),
  );
  if (!m) return undefined;
  if ("conflict" in m) return m;
  s[3] = String(m.index);
  if (m.id === undefined) return undefined;
  const { removed, moved } = walk.changes;
  if (removed.has(componentKey(theirs.id, m.id))) return { conflict: "removed" };
  for (const a of ancestorsOf(theirs, m.id)) {
    if (removed.has(componentKey(theirs.id, a))) return { conflict: "removed" };
    if (moved.has(componentKey(theirs.id, a))) return { conflict: "moved" };
  }
  if (s.length < 6 || s[4] !== "children") return undefined;
  const k = mapIndex(
    walk,
    5,
    t.find((c) => c.id === m.id)?.children ?? [],
    o[m.index]?.children ?? [],
  );
  if (k && "conflict" in k) return k;
  if (k) s[5] = String(k.index);
  return undefined;
}

/** One pointer of an op, from the writer's draft onto the room's. */
export function mapPointer(
  pointer: string,
  shapes: { theirs: PageShape; ours: PageShape; changes: StructureChanges },
  insert: boolean,
): Mapped {
  const segments = pointerSegments(pointer);
  if (segments?.[0] !== "sections" || segments.length < 2) return { pointer };
  const walk: Walk = { segments: [...segments], insert, changes: shapes.changes };
  const m = mapIndex(
    walk,
    1,
    shapes.theirs.sections.map((s) => s.id),
    shapes.ours.sections.map((s) => s.id),
  );
  if (!m) return { pointer };
  if ("conflict" in m) return m;
  walk.segments[1] = String(m.index);
  if (m.id !== undefined) {
    if (shapes.changes.removed.has(sectionKey(m.id))) return { conflict: "removed" };
    const inside = segments.length > 2;
    if (inside && shapes.changes.moved.has(sectionKey(m.id))) return { conflict: "moved" };
    const theirs = shapes.theirs.sections.find((s) => s.id === m.id);
    const ours = shapes.ours.sections[m.index];
    const c = theirs && ours ? mapComponent(walk, theirs, ours) : undefined;
    if (c) return c;
  }
  return { pointer: pointerOf(walk.segments) };
}

const INSERTS: ReadonlySet<PatchOp["op"]> = new Set(["add", "move", "copy"]);

/**
 * The ops of a stale batch rebased onto the room's draft, all or nothing: every conflict is an
 * issue with the writer's pointer.
 */
export function rebaseOps(input: RebaseInput): RebaseResult {
  let theirs = input.theirs;
  let ours = input.ours;
  const out: PatchOp[] = [];
  const issues: LiveIssue[] = [];
  const failed = new Set<number>();
  for (const [index, op] of input.ops.entries()) {
    if (input.skip?.has(index)) {
      theirs = applyToShape(theirs, op);
      continue;
    }
    const conflict = (code: RebaseConflict, pointer: string) => {
      issues.push({ code, pointer });
      failed.add(index);
    };
    const mapped: PatchOp = { ...op };
    if (op.op === "move" || op.op === "copy") {
      if (typeof op.from !== "string") {
        out.push(mapped);
        continue;
      }
      const from = mapPointer(op.from, { theirs, ours, changes: input.changes }, false);
      if ("conflict" in from) conflict(from.conflict, op.from);
      else mapped.from = from.pointer;
    }
    // A move inserts into the list as it is once its source is gone.
    const taken = (shape: PageShape, from: string | undefined) =>
      op.op === "move" && from !== undefined
        ? applyToShape(shape, { op: "remove", path: from })
        : shape;
    const path = mapPointer(
      op.path,
      { theirs: taken(theirs, op.from), ours: taken(ours, mapped.from), changes: input.changes },
      INSERTS.has(op.op),
    );
    if ("conflict" in path) conflict(path.conflict, op.path);
    else mapped.path = path.pointer;
    theirs = applyToShape(theirs, op);
    ours = applyToShape(ours, mapped);
    out.push(mapped);
  }
  return issues.length ? { ok: false, issues, failed: [...failed] } : { ok: true, ops: out };
}
