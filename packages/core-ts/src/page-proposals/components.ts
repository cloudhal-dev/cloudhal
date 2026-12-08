/**
 * The components of a page proposal: what a person accepts or leaves, one by one (RFC-0058 §6,
 * "accepted per component"). Every op belongs to exactly one component, read from the pointer it
 * changes (a `move` or `copy`: the pointer it takes from) against the draft the op was written
 * for, so the id is the one the agent addressed. The ids reuse C2's shape keys (`page-shape.ts`):
 *
 * - `c:<sectionId>/<componentId>`: one component of a surface section (its props, its children
 *   list, the component itself added, replaced, moved or removed);
 * - `s:<sectionId>`: a top-level section as a whole, or what in it is not one component (a
 *   section's own fields, its whole component list). Ops inside a section the proposal itself
 *   adds belong to that section, so it is accepted whole;
 * - `p:title`, `p:seo`, `p:sections`: the page's title, its SEO, or its whole section list.
 *
 * Pure.
 */
import { applyToShape, componentKey, type PageShape, sectionKey } from "../live/page-shape.ts";
import { pointerSegments } from "../surfaces/bindings/values.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";
import { type PageProposalPatch, shapesOf } from "./types.ts";

export type PageComponentKind = "component" | "section" | "page";

/** One component a proposal changes, as a person picks from them. */
export interface PageComponent {
  id: string;
  kind: PageComponentKind;
  sectionId?: string;
  componentId?: string;
  /** For `page`: `title`, `seo` or `sections`. */
  field?: string;
  /** How many of the proposal's ops change it. */
  ops: number;
}

const INDEX = /^(?:0|[1-9][0-9]{0,8})$/;

const idOf = (v: unknown): string | undefined => {
  const id = (v as { id?: unknown } | null)?.id;
  return typeof v === "object" && v !== null && typeof id === "string" && id ? id : undefined;
};

/** The id at `segment` of `ids`, or the inserted value's when the op inserts there. */
function idAt(ids: readonly string[], segment: string, inserted: unknown): string | undefined {
  if (inserted !== undefined) return idOf(inserted);
  return INDEX.test(segment) ? ids[Number(segment)] : undefined;
}

/** The component an op of a write belongs to, its write's draft being `shape`. */
function keyOf(op: PatchOp, shape: PageShape, added: ReadonlySet<string>): string {
  const takes = (op.op === "move" || op.op === "copy") && typeof op.from === "string";
  const s = pointerSegments(takes ? (op.from as string) : op.path);
  if (s?.[0] !== "sections") return `p:${s?.[0] ?? ""}`;
  if (s.length < 2) return "p:sections";
  const inserts = !takes && op.op === "add";
  const sectionId = idAt(
    shape.sections.map((x) => x.id),
    s[1] as string,
    inserts && s.length === 2 ? op.value : undefined,
  );
  if (sectionId === undefined) return "p:sections";
  if (added.has(sectionId) || s[2] !== "components" || s.length < 4) return sectionKey(sectionId);
  const section = shape.sections.find((x) => x.id === sectionId);
  const componentId = idAt(
    (section?.components ?? []).map((c) => c.id),
    s[3] as string,
    inserts && s.length === 4 ? op.value : undefined,
  );
  return componentId === undefined ? sectionKey(sectionId) : componentKey(sectionId, componentId);
}

/** The component of each op of one write planned against `shape`. */
export function opComponents(ops: readonly PatchOp[], shape: PageShape): string[] {
  const added = new Set<string>();
  let at = shape;
  return ops.map((op) => {
    const key = keyOf(op, at, added);
    const s = pointerSegments(op.path);
    if (op.op === "add" && s?.[0] === "sections" && s.length === 2) {
      const id = idOf(op.value);
      if (id) added.add(id);
    }
    at = applyToShape(at, op);
    return key;
  });
}

/** The component of every op, write by write. */
export function patchComponents(patches: readonly PageProposalPatch[]): string[][] {
  const shapes = shapesOf(patches);
  return patches.map((p, i) => opComponents(p.ops, shapes[i] as PageShape));
}

/** A component id read back (`componentsOf`'s kinds). */
function describe(id: string, ops: number): PageComponent {
  if (id.startsWith("c:")) {
    const rest = id.slice(2);
    const slash = rest.indexOf("/");
    return {
      id,
      kind: "component",
      sectionId: rest.slice(0, slash),
      componentId: rest.slice(slash + 1),
      ops,
    };
  }
  if (id.startsWith("s:")) return { id, kind: "section", sectionId: id.slice(2), ops };
  return { id, kind: "page", field: id.slice(2), ops };
}

/** The proposal's components, in the order its ops first change them. */
export function componentsOf(patches: readonly PageProposalPatch[]): PageComponent[] {
  const counts = new Map<string, number>();
  for (const keys of patchComponents(patches))
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([id, n]) => describe(id, n));
}
