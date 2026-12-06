/**
 * RFC-0053 §2 (kept by RFC-0057 §1): the published page is the schema. A post names its Form as
 * `<nodeId>:<surfaceId>:<componentId>`; `formSpecOf` reads that Form out of its surface as written
 * (the writers checked it then), so a post is checked against nothing the browser sent but values.
 * Pure and Worker-safe.
 */
import type { FormRef, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { FORM_CONTROLS, formMembers } from "@cloudhal/core-ts/surfaces";

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const SURFACE_ID = /^(?:[a-z]+_[A-Za-z0-9]{6,32}|[a-z][a-z0-9-]{0,40})$/;
const COMPONENT_ID = /^[a-z][a-z0-9-]{0,40}$/;
/** The longest ref a post may name (three bounded parts and two colons). */
export const MAX_REF_LENGTH = 33 + 1 + 48 + 1 + 41;

/**
 * Splits a post's `_form` into a `FormRef` with `indexOf` (never a regex over the whole input) and
 * checks each part against its anchored, bounded pattern; `undefined` when it is not one.
 */
export function parseFormRef(raw: unknown): FormRef | undefined {
  if (typeof raw !== "string" || raw.length > MAX_REF_LENGTH) return undefined;
  const a = raw.indexOf(":");
  const b = a < 0 ? -1 : raw.indexOf(":", a + 1);
  if (a < 0 || b < 0) return undefined;
  const nodeId = raw.slice(0, a);
  const surfaceId = raw.slice(a + 1, b);
  const componentId = raw.slice(b + 1);
  if (!ID.test(nodeId) || !SURFACE_ID.test(surfaceId) || !COMPONENT_ID.test(componentId))
    return undefined;
  return { nodeId, surfaceId, componentId };
}

export const formRefString = (ref: FormRef): string =>
  `${ref.nodeId}:${ref.surfaceId}:${ref.componentId}`;

/**
 * The Form's HTML id as the renderer draws it (`surfaceScope` + component id in
 * `@cloudhal/astro-renderer`): the answer's fragments `#<id>-sent`, `-error` and `-busy` name its
 * notes.
 */
export const formDomId = (ref: FormRef): string => `ch-${ref.surfaceId}-${ref.componentId}`;

/** How a field's answer is read and delivered. */
export type FieldKind =
  | "text"
  | "long"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  | "choice"
  | "choices"
  | "flag";

export interface FieldSpec {
  /** The key the answer is posted under. */
  readonly name: string;
  /** The label as published (copied into the delivered document, never taken from the browser). */
  readonly label: string;
  readonly kind: FieldKind;
  readonly required: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  /** NumberField and DateField bounds (a DateField's as `YYYY-MM-DD`). */
  readonly min?: number | string;
  readonly max?: number | string;
  /** Select, RadioGroup, CheckboxGroup: the values an answer may name. */
  readonly options?: readonly string[];
  /** CheckboxGroup: how many boxes. */
  readonly minItems?: number;
  readonly maxItems?: number;
}

export interface FormSpec {
  readonly ref: FormRef;
  readonly purpose: string;
  readonly fields: readonly FieldSpec[];
  /** The Form's `redirect` path, when it has one: success goes there instead of `#<id>-sent`. */
  readonly redirect?: string;
}

/** Caps for fields that set none: a TextField's answer, a TextArea's. */
export const DEFAULT_MAX = { text: 200, long: 5000, url: 2048, email: 384, tel: 32 } as const;
const LABEL_MAX = 200;

const props = (c: SurfaceComponent): Record<string, unknown> =>
  c.props && typeof c.props === "object" ? (c.props as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** An option's value: a plain string (Select) or `{ value, label }` (RadioGroup, CheckboxGroup). */
function optionValues(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((o) => (typeof o === "string" ? o : str((o as { value?: unknown } | null)?.value)))
    .filter((o): o is string => o !== undefined);
}

const TEXT_KINDS: Readonly<Record<string, FieldKind>> = {
  email: "email",
  tel: "tel",
  url: "url",
};

function kindOf(c: SurfaceComponent, p: Record<string, unknown>): FieldKind {
  switch (c.component) {
    case "TextField":
      return TEXT_KINDS[str(p.kind) ?? ""] ?? "text";
    case "TextArea":
      return "long";
    case "NumberField":
      return "number";
    case "DateField":
      return "date";
    case "Select":
    case "RadioGroup":
      return "choice";
    case "CheckboxGroup":
      return "choices";
    default:
      return "flag"; // Checkbox, Switch
  }
}

function fieldSpec(c: SurfaceComponent): FieldSpec | undefined {
  const p = props(c);
  const name = str(p.name);
  if (!name) return undefined;
  const kind = kindOf(c, p);
  const bounds =
    kind === "number"
      ? { min: num(p.min), max: num(p.max) }
      : kind === "date"
        ? { min: str(p.min), max: str(p.max) }
        : {};
  const spec: Record<string, unknown> = {
    name,
    label: (str(p.label) ?? name).slice(0, LABEL_MAX),
    kind,
    required: p.required === true,
    minLength: int(p.minLength),
    maxLength: int(p.maxLength),
    ...bounds,
    ...(kind === "choice" || kind === "choices" ? { options: optionValues(p.options) } : {}),
    minItems: int(p.minItems),
    maxItems: int(p.maxItems),
  };
  for (const k of Object.keys(spec)) if (spec[k] === undefined) delete spec[k];
  return spec as unknown as FieldSpec;
}

/** The Form `componentId` of a surface as a spec, or `undefined` when there is no such Form. */
export function formSpecOf(
  section: Pick<SurfaceSection, "id" | "components">,
  ref: FormRef,
): FormSpec | undefined {
  const form = section.components.find((c) => c.id === ref.componentId);
  if (form?.component !== "Form") return undefined;
  const members = formMembers(section.components).get(form.id) ?? [];
  const byId = new Map(section.components.map((c) => [c.id, c]));
  const fields: FieldSpec[] = [];
  for (const id of members) {
    const c = byId.get(id);
    if (!c || !FORM_CONTROLS.has(c.component)) continue;
    const f = fieldSpec(c);
    if (f && !fields.some((x) => x.name === f.name)) fields.push(f);
  }
  const p = props(form);
  const redirect = str(p.redirect);
  return {
    ref,
    purpose: str(p.purpose) ?? "contact",
    fields,
    ...(redirect ? { redirect } : {}),
  };
}
