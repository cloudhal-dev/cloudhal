/**
 * RFC-0053 §6 (kept by RFC-0057 §6): a Form's signature, what a person who holds `forms:write`
 * signs off on. It covers the Form and everything it holds, as written: its ref, purpose, field
 * names, kinds, constraints, autocomplete tokens and every text. Any change to it is a change to
 * the form, so the writers refuse it without `forms:write` and a publish carrying it waits for a
 * person in every mode. Pure and Worker-safe.
 */
import type { Section, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { canonicalJson } from "../hash.ts";
import { bodySurfaces } from "./body.ts";
import { FORM_CONTROLS } from "./catalog/traits.ts";
import { formMembers } from "./form-mode.ts";

/** A field as a person approving the form reads it ("collects: email, phone, 2 text fields"). */
export interface FormField {
  /** The key the answer is sent under. */
  readonly name: string;
  /** The primitive (`TextField`, `Checkbox`, …). */
  readonly component: string;
  /** A TextField's `kind` (`email`, `tel`, …), when it has one. */
  readonly kind?: string;
  readonly required: boolean;
  readonly autocomplete?: string;
}

/** One Form of a node. */
export interface FormInfo {
  /** `<surface>:<component>`: the post ref without its node (RFC-0053 §2). */
  readonly ref: string;
  readonly purpose: string;
  readonly fields: readonly FormField[];
  /** The Form and its members as written, canonical: equal signatures, the same form. */
  readonly signature: string;
}

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const props = (c: SurfaceComponent): Record<string, unknown> =>
  c.props && typeof c.props === "object" ? (c.props as Record<string, unknown>) : {};

function fieldOf(c: SurfaceComponent): FormField {
  const p = props(c);
  const kind = text(p.kind);
  const autocomplete = text(p.autocomplete);
  return {
    name: text(p.name) ?? "",
    component: c.component,
    ...(kind ? { kind } : {}),
    required: p.required === true,
    ...(autocomplete ? { autocomplete } : {}),
  };
}

/** The Forms of one surface, in document order. */
export function surfaceForms(section: Pick<SurfaceSection, "id" | "components">): FormInfo[] {
  const members = formMembers(section.components);
  if (members.size === 0) return [];
  const byId = new Map<string, SurfaceComponent>();
  for (const c of section.components) if (!byId.has(c.id)) byId.set(c.id, c);
  const out: FormInfo[] = [];
  for (const [id, ids] of members) {
    const form = byId.get(id) as SurfaceComponent;
    const held = ids.map((m) => byId.get(m)).filter((c): c is SurfaceComponent => c !== undefined);
    out.push({
      ref: `${section.id}:${id}`,
      purpose: text(props(form).purpose) ?? "",
      fields: held.filter((c) => FORM_CONTROLS.has(c.component)).map(fieldOf),
      signature: canonicalJson([form, ...held]),
    });
  }
  return out;
}

/** What a node holds that may carry Forms: page sections, the footer region, a markdown body. */
export interface FormSource {
  readonly sections?: readonly Section[] | undefined;
  readonly markdown?: string | undefined;
}

/** Every Form of a node by ref. */
export function nodeForms(source: FormSource): Map<string, FormInfo> {
  const out = new Map<string, FormInfo>();
  const add = (section: Pick<SurfaceSection, "id" | "components">) => {
    for (const f of surfaceForms(section)) if (!out.has(f.ref)) out.set(f.ref, f);
  };
  for (const s of source.sections ?? []) if (s.kind === "surface") add(s);
  if (source.markdown?.includes("Form"))
    for (const fence of bodySurfaces(source.markdown)) add(fence.section);
  return out;
}

/**
 * The Forms `after` adds or changes compared with `before`. A Form removed is not listed: taking a
 * form away asks nobody for anything.
 */
export function changedForms(
  before: ReadonlyMap<string, FormInfo>,
  after: ReadonlyMap<string, FormInfo>,
): FormInfo[] {
  return [...after.values()].filter((f) => before.get(f.ref)?.signature !== f.signature);
}
