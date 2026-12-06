/**
 * RFC-0053 §1 rule 1: a field is in *form mode* when a `Form` holds it, at any depth. Form-mode
 * fields are written out, never bound: they send what the reader enters instead of writing it to
 * the surface's data, so they need no interaction runtime. Pure and Worker-safe.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { SURFACE_LIMITS } from "./shared.ts";

const kids = (c: SurfaceComponent): readonly unknown[] =>
  Array.isArray(c.children) ? c.children : [];

/**
 * The ids each Form holds, at any depth in reading order, by the Form's id. A walk never visits an
 * id twice and stops at the surface's depth limit, so a broken graph (loops, shared children)
 * still ends; the graph checks report those.
 */
export function formMembers(components: readonly SurfaceComponent[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!components.some((c) => c.component === "Form")) return out;
  const byId = new Map<string, SurfaceComponent>();
  for (const c of components) if (!byId.has(c.id)) byId.set(c.id, c);
  for (const form of components) {
    if (form.component !== "Form" || out.has(form.id)) continue;
    const seen = new Set<string>([form.id]);
    const members: string[] = [];
    const walk = (c: SurfaceComponent, depth: number) => {
      if (depth > SURFACE_LIMITS.depth) return;
      for (const k of kids(c)) {
        if (typeof k !== "string" || seen.has(k)) continue;
        seen.add(k);
        const child = byId.get(k);
        if (!child) continue;
        members.push(k);
        walk(child, depth + 1);
      }
    };
    walk(form, 1);
    out.set(form.id, members);
  }
  return out;
}

/** Every id some Form holds. */
export function formModeIds(components: readonly SurfaceComponent[]): Set<string> {
  const out = new Set<string>();
  for (const members of formMembers(components).values()) for (const id of members) out.add(id);
  return out;
}
