/**
 * RFC-0053 §1's form-mode rules, for every Form of a surface and what it holds:
 * 1. A field in a Form has a `name`, unique within the Form. Nothing inside a Form is bound or
 *    computed, and nothing has `visible`: the published page is the schema a post is checked
 *    against, so it says everything literally.
 * 2. A Form holds only `Stack`, `Grid`, `Fieldset`, `Heading`, `Text`, `Stepper` (`stepper.ts`)
 *    and fields, 1 to 30 fields,
 *    and never another Form. It draws its own send button, so no Button, Link or overlay.
 * 3. No box is ticked in advance (`Checkbox`, `Switch`, `CheckboxGroup`).
 * 4. The deny-list (`form-deny-list.ts`): no text of the Form or anything in it, field names
 *    included, asks for credentials, payment or identity data. A hit is never repaired.
 * 5. RFC-0056 §3: a field's help is at most 150 characters, the budget of the description a
 *    browser agent reads for it (`toolparamdescription`, `form-tools.ts`). A Form's title is a
 *    Heading (at most 300), which always fits its tool description.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isDynamic } from "../bindings/values.ts";
import { FORM_CONTROLS } from "../catalog/traits.ts";
import { formMembers } from "../form-mode.ts";
import { TOOL_BUDGETS } from "../form-tools.ts";
import { isObj } from "../shared.ts";
import { formSensitiveWord } from "./form-deny-list.ts";
import { checkNewsletter, type FormField } from "./newsletter.ts";

/** At most this many fields in one Form (RFC-0053 §1). */
export const MAX_FORM_FIELDS = 30;
/** What a Form holds besides its fields. */
export const FORM_LAYOUT: readonly string[] = [
  "Stack",
  "Grid",
  "Fieldset",
  "Heading",
  "Text",
  "Stepper",
];
/** Props that hold a path or a closed token, not words a reader reads. */
const NOT_TEXT = new Set(["autocomplete", "purpose", "privacyHref", "redirect"]);
/** How deep a prop's value is walked for bindings and words (an option list is two levels). */
const DEPTH = 4;

const SENSITIVE =
  "Cloudhal forms never ask for passwords, card or bank details, ID numbers or sign-in codes";

/** Whether a prop's value is, or holds, a binding or a call. */
function bound(v: unknown, depth = 0): boolean {
  if (isDynamic(v)) return true;
  if (depth >= DEPTH) return false;
  if (Array.isArray(v)) return v.some((x) => bound(x, depth + 1));
  return isObj(v) && Object.values(v).some((x) => bound(x, depth + 1));
}

/** The first deny-listed word in a prop's value (strings at any depth), as the list spells it. */
function sensitive(v: unknown, depth = 0): string | undefined {
  if (typeof v === "string") return formSensitiveWord(v);
  if (depth >= DEPTH) return undefined;
  const items = Array.isArray(v) ? v : isObj(v) ? Object.values(v) : [];
  for (const x of items) {
    const hit = sensitive(x, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

/** Rules 1 and 4 for one component's props: literal, and no deny-listed word. */
function checkProps(c: SurfaceComponent, at: string, issues: PropsIssue[]): void {
  if (!isObj(c.props)) return;
  for (const [key, v] of Object.entries(c.props)) {
    if (bound(v))
      issues.push({
        path: `${at}/props/${key}`,
        message:
          "inside a Form everything is written out, never bound or computed: the published page is what a post is checked against",
      });
    if (NOT_TEXT.has(key)) continue;
    // A field's name is words too ("card_number"): read with its underscores as spaces.
    const hit = sensitive(key === "name" && typeof v === "string" ? v.replaceAll("_", " ") : v);
    if (hit)
      issues.push({
        path: `${at}/props/${key}`,
        message: `${SENSITIVE}: "${hit}" is refused here${hit === "pin" ? ' (for a postal code, write "postal code")' : ""}`,
        reason: "form_sensitive_text",
      });
  }
}

/**
 * Rules 1, 3 and 5 for one field: its name, unique in the Form, nothing ticked in advance, and its
 * help within the agent budget.
 */
function checkField(
  c: SurfaceComponent,
  at: string,
  names: Map<string, string>,
  issues: PropsIssue[],
): void {
  const p = isObj(c.props) ? c.props : {};
  if (typeof p.name !== "string")
    issues.push({
      path: `${at}/props/name`,
      message:
        "a field in a Form needs a name, the key its answer is sent under (lowercase letters, digits and _, e.g. email)",
    });
  else if (names.has(p.name))
    issues.push({
      path: `${at}/props/name`,
      message: `"${p.name}" already names "${names.get(p.name)}" in this Form: one name per field`,
    });
  else names.set(p.name, c.id);
  if (typeof p.help === "string" && p.help.length > TOOL_BUDGETS.parameter)
    issues.push({
      path: `${at}/props/help`,
      message: `in a Form, help is at most ${TOOL_BUDGETS.parameter} characters (this one has ${p.help.length}): a reader's browser agent reads it as the field's description`,
    });
  const ticked =
    ((c.component === "Checkbox" || c.component === "Switch") && p.checked === true) ||
    (c.component === "CheckboxGroup" && Array.isArray(p.value) && p.value.length > 0);
  if (ticked)
    issues.push({
      path: `${at}/props/${c.component === "CheckboxGroup" ? "value" : "checked"}`,
      message: `nothing is ticked in advance in a Form: start it at ${c.component === "CheckboxGroup" ? "[]" : "false"}, the reader ticks it`,
    });
}

/** Every Form's rules (see the module comment). */
export function checkForms(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  const forms = formMembers(components);
  if (!forms.size) return;
  const index = new Map<string, number>();
  components.forEach((c, i) => {
    if (!index.has(c.id)) index.set(c.id, i);
  });
  for (const [formId, members] of forms) {
    const fi = index.get(formId) as number;
    checkProps(components[fi] as SurfaceComponent, `/components/${fi}`, issues);
    const names = new Map<string, string>();
    const fields: FormField[] = [];
    for (const id of members) {
      const i = index.get(id) as number;
      const c = components[i] as SurfaceComponent;
      const at = `/components/${i}`;
      if (
        c.component === "Form" ||
        !(FORM_CONTROLS.has(c.component) || FORM_LAYOUT.includes(c.component))
      ) {
        issues.push({
          path: `${at}/component`,
          message:
            c.component === "Form"
              ? "a Form never holds another Form"
              : `a Form holds only ${FORM_LAYOUT.join(", ")} and fields: "${id}" is a ${c.component} (the Form draws its own send button)`,
          reason: "wrong_child",
        });
        continue;
      }
      if (c.visible !== undefined)
        issues.push({
          path: `${at}/visible`,
          message: "everything in a Form is shown: a hidden field would still be asked for",
        });
      checkProps(c, at, issues);
      if (!FORM_CONTROLS.has(c.component)) continue;
      fields.push({ c, at });
      checkField(c, at, names, issues);
    }
    if (fields.length === 0 || fields.length > MAX_FORM_FIELDS)
      issues.push({
        path: `/components/${fi}/children`,
        message: `a Form holds 1 to ${MAX_FORM_FIELDS} fields (this one has ${fields.length})`,
      });
    checkNewsletter(components[fi] as SurfaceComponent, `/components/${fi}`, fields, issues);
  }
}
