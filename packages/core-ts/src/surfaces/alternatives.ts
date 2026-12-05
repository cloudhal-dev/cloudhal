/**
 * RFC-0051 §3 "Refusals name the alternatives": an `invalid_props` or `invalid_surface` issue
 * carries, as data, what fits at its pointer: the props the object there takes (`allowedProps`, for
 * an unknown prop) or the values an enum takes (`allowedValues`). A model reading them fixes its call
 * in one more try instead of guessing (UI SDK's agent errors). Pure and Worker-safe.
 */
import type { Section } from "@cloudhal/core-contracts";
import type { PropsIssue, PropsSchema } from "../blocks.ts";
import type { Catalog } from "./catalog/index.ts";
import { isObj } from "./shared.ts";

/** What fits at an issue's pointer; both absent when the schema says nothing more. */
export interface Allowed {
  readonly allowedProps?: string[];
  readonly allowedValues?: unknown[];
}

const LIST = 30;

/** The props or enum values the schema allows at `path` (slash-separated, relative to the props). */
export function allowedAt(schema: PropsSchema, path: string): Allowed {
  const segs = path.split("/").filter((s) => s !== "");
  let s: unknown = schema;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i] as string;
    if (!isObj(s)) return {};
    if (s.type === "array") {
      if (!Number.isInteger(Number(seg))) return {};
      s = s.items;
      continue;
    }
    const props = isObj(s.properties) ? s.properties : undefined;
    if (!props) return {};
    if (!Object.hasOwn(props, seg))
      return i === segs.length - 1 ? { allowedProps: Object.keys(props).slice(0, LIST) } : {};
    s = props[seg];
  }
  if (!isObj(s)) return {};
  const values = Array.isArray(s.enum)
    ? s.enum
    : isObj(s.items) && Array.isArray(s.items.enum)
      ? s.items.enum
      : undefined;
  return values ? { allowedValues: values.slice(0, LIST) } : {};
}

/** Issues on a block's props with what fits at each (`path` relative to the props). */
export function withAllowed<I extends PropsIssue>(
  schema: PropsSchema | undefined,
  issues: readonly I[],
): (I & Allowed)[] {
  return issues.map((i) => (schema ? { ...i, ...allowedAt(schema, i.path) } : i));
}

/**
 * Surface issues on a page (paths from `checkPageSurfaces`) with what fits at each prop pointer,
 * read from the catalog entry of the component it points into.
 */
export function surfaceIssuesWithAllowed<I extends PropsIssue>(
  sections: readonly Section[],
  catalog: Catalog,
  issues: readonly I[],
): (I & Allowed)[] {
  return issues.map((i) => {
    // `/sections/<i>/components/<j>/props/<rest>`, read segment by segment (no pattern).
    const segs = i.path.split("/");
    if (segs[1] !== "sections" || segs[3] !== "components" || segs[5] !== "props") return i;
    const s = sections[Number(segs[2])];
    const c = s?.kind === "surface" ? s.components[Number(segs[4])] : undefined;
    const entry = c ? catalog.get(c.component) : undefined;
    return entry ? { ...i, ...allowedAt(entry.schema, segs.slice(6).join("/")) } : i;
  });
}
