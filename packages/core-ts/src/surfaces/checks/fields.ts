/**
 * RFC-0053 §1: the rules across a field's props a prop schema can't say. `name` is never a
 * reserved one (`website`, stage B's honeypot), and `minLength` is at most `maxLength` (or the
 * field's own ceiling when `maxLength` is left out). Names unique within a form are stage B's.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { RESERVED_FIELD_NAMES } from "../catalog/specs/field-props.ts";
import { FORM_CONTROLS } from "../catalog/traits.ts";
import { isObj } from "../shared.ts";

/** The most a text field holds when `maxLength` is left out. */
const CEILING: Readonly<Record<string, number>> = { TextField: 500, TextArea: 5000 };

/** Each field's name and length rules (see the module comment). */
export function checkFields(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  components.forEach((c, i) => {
    if (!FORM_CONTROLS.has(c.component) || !isObj(c.props)) return;
    const at = `/components/${i}/props`;
    const { name, minLength, maxLength } = c.props;
    if (typeof name === "string" && RESERVED_FIELD_NAMES.includes(name))
      issues.push({ path: `${at}/name`, message: `another name: ${name} is reserved` });
    const ceiling = CEILING[c.component];
    if (ceiling === undefined || !Number.isInteger(minLength)) return;
    const max = Number.isInteger(maxLength) ? Number(maxLength) : ceiling;
    if (Number(minLength) > max)
      issues.push({ path: `${at}/minLength`, message: `at most maxLength (${max})` });
  });
}
