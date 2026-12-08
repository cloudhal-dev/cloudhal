/**
 * A page's shape for RFC-0058 §4's sequenced patches: only what carries a stable id — sections, a
 * surface's components and their `children` lists — so a pointer written against one draft can be
 * read as ids and found again in another. Shapes follow a batch op by op (`applyToShape`) and say
 * what a committed patch did to the structure (`structureChanges`): what it removed and what it
 * moved. Pure.
 */
import { canonicalJson } from "../hash.ts";
import { pointerSegments } from "../surfaces/bindings/values.ts";
import { applyPatch, type PatchOp } from "../surfaces/patch/json-patch.ts";
import { sectionChanges } from "./page-change.ts";

export interface ComponentShape {
  id: string;
  children?: string[];
}

export interface SectionShape {
  id: string;
  /** A surface's components. */
  components?: ComponentShape[];
}

export interface PageShape {
  sections: SectionShape[];
}

/** What committed patches did to a page's structure, by key (`sectionKey`, `componentKey`). */
export interface StructureChanges {
  removed: ReadonlySet<string>;
  moved: ReadonlySet<string>;
}

export const sectionKey = (sectionId: string): string => `s:${sectionId}`;
export const componentKey = (sectionId: string, componentId: string): string =>
  `c:${sectionId}/${componentId}`;

export const NO_CHANGES: StructureChanges = { removed: new Set(), moved: new Set() };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const idOf = (v: unknown): string => (isRecord(v) && typeof v.id === "string" ? v.id : "");

function componentShape(v: unknown): ComponentShape {
  const out: ComponentShape = { id: idOf(v) };
  if (isRecord(v) && Array.isArray(v.children))
    out.children = v.children.filter((c): c is string => typeof c === "string");
  return out;
}

function sectionShape(v: unknown): SectionShape {
  const out: SectionShape = { id: idOf(v) };
  if (isRecord(v) && Array.isArray(v.components)) out.components = v.components.map(componentShape);
  return out;
}

/** The shape of a page (or of anything with `sections`). */
export function shapeOf(page: { sections: readonly unknown[] }): PageShape {
  return { sections: page.sections.map(sectionShape) };
}

export const sameShape = (a: PageShape, b: PageShape): boolean =>
  a === b || canonicalJson(a) === canonicalJson(b);

/** Where in the shape a pointer's segments end, or `undefined` outside it. */
function shapeLevel(s: readonly string[]): ((v: unknown) => unknown) | undefined {
  if (s[0] !== "sections") return undefined;
  const id = (v: unknown) => v;
  switch (s.length) {
    case 1:
      return (v) => (Array.isArray(v) ? v.map(sectionShape) : v);
    case 2:
      return sectionShape;
    case 3:
      if (s[2] === "id") return id;
      if (s[2] === "components") return (v) => (Array.isArray(v) ? v.map(componentShape) : v);
      return undefined;
    case 4:
      return s[2] === "components" ? componentShape : undefined;
    case 5:
      if (s[2] !== "components") return undefined;
      if (s[4] === "id") return id;
      if (s[4] === "children")
        return (v) => (Array.isArray(v) ? v.filter((c) => typeof c === "string") : v);
      return undefined;
    case 6:
      return s[2] === "components" && s[4] === "children" ? id : undefined;
    default:
      return undefined;
  }
}

const inShape = (pointer: string | undefined): boolean => {
  const s = pointer === undefined ? undefined : pointerSegments(pointer);
  return s !== undefined && shapeLevel(s) !== undefined;
};

/** `op` as it acts on a shape, or `undefined` when it leaves the shape as it is. */
export function shapeOp(op: PatchOp): PatchOp | undefined {
  const s = pointerSegments(op.path);
  const project = s ? shapeLevel(s) : undefined;
  switch (op.op) {
    case "test":
      return undefined;
    case "remove":
      return project ? op : undefined;
    case "add":
    case "replace":
      return project ? { op: op.op, path: op.path, value: project(op.value) } : undefined;
    case "move":
      // A move out of the shape into it brings something with no ids: only its removal counts.
      if (!inShape(op.from)) return undefined;
      return project ? op : { op: "remove", path: op.from as string };
    case "copy":
      return project && inShape(op.from) ? op : undefined;
  }
}

/** The shape after `op`; the same shape when the op leaves it alone or does not apply to it. */
export function applyToShape(shape: PageShape, op: PatchOp): PageShape {
  const projected = shapeOp(op);
  if (!projected) return shape;
  try {
    return applyPatch(shape, [projected]);
  } catch {
    // The patch itself fails on the draft too; `patchPage` reports it.
    return shape;
  }
}

/** Each component's parent in a surface (the component whose `children` names it). */
export function parentsOf(section: SectionShape): Map<string, string> {
  const parents = new Map<string, string>();
  for (const c of section.components ?? [])
    for (const child of c.children ?? []) if (!parents.has(child)) parents.set(child, c.id);
  return parents;
}

/** A component's ancestors in its surface, nearest first. */
export function ancestorsOf(section: SectionShape, componentId: string): string[] {
  const parents = parentsOf(section);
  const out: string[] = [];
  const seen = new Set([componentId]);
  for (let p = parents.get(componentId); p !== undefined && !seen.has(p); p = parents.get(p)) {
    out.push(p);
    seen.add(p);
  }
  return out;
}

const ids = (list: readonly { id: string }[]) => list.map((x) => ({ id: x.id }));

function componentChanges(
  sectionId: string,
  before: SectionShape,
  after: SectionShape,
  out: { removed: Set<string>; moved: Set<string> },
): void {
  const now = new Map((after.components ?? []).map((c) => [c.id, c]));
  const parentsBefore = parentsOf(before);
  const parentsAfter = parentsOf(after);
  for (const c of before.components ?? []) {
    if (!now.has(c.id)) out.removed.add(componentKey(sectionId, c.id));
    else if (parentsBefore.get(c.id) !== parentsAfter.get(c.id))
      out.moved.add(componentKey(sectionId, c.id));
  }
  // Reordered among the same parent's children.
  for (const c of before.components ?? []) {
    const later = now.get(c.id);
    if (!later?.children || !c.children) continue;
    const children = (list: string[]) => list.map((id) => ({ id }));
    for (const id of sectionChanges(children(c.children), children(later.children)).moved)
      out.moved.add(componentKey(sectionId, id));
  }
}

/** What going from `before` to `after` removed and moved: sections, and components in surfaces. */
export function structureChanges(before: PageShape, after: PageShape): StructureChanges {
  if (sameShape(before, after)) return NO_CHANGES;
  const removed = new Set<string>();
  const moved = new Set<string>();
  const top = sectionChanges(ids(before.sections), ids(after.sections));
  for (const id of top.removed) removed.add(sectionKey(id));
  for (const id of top.moved) moved.add(sectionKey(id));
  const now = new Map(after.sections.map((s) => [s.id, s]));
  for (const s of before.sections) {
    const later = now.get(s.id);
    if (later) componentChanges(s.id, s, later, { removed, moved });
    else for (const c of s.components ?? []) removed.add(componentKey(s.id, c.id));
  }
  return { removed, moved };
}

/** The union of several patches' changes. */
export function mergeChanges(list: readonly StructureChanges[]): StructureChanges {
  const busy = list.filter((c) => c !== NO_CHANGES);
  if (busy.length === 0) return NO_CHANGES;
  if (busy.length === 1) return busy[0] as StructureChanges;
  return {
    removed: new Set(busy.flatMap((c) => [...c.removed])),
    moved: new Set(busy.flatMap((c) => [...c.moved])),
  };
}
