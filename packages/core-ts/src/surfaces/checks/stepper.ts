/**
 * RFC-0053 §1 stage C (P8d): where a `Stepper` may stand and how many steps it has. It splits one
 * Form into steps, so it stands directly inside a Form (never in a Stack around one, never outside
 * a Form), one per Form, never in a newsletter Form (at most four fields), with 2 to 8 steps. That
 * each step is a `Fieldset` is the spec's `children` list (`component.ts`).
 */
import { STEPPER_STEPS } from "../catalog/specs/stepper.ts";
import { isObj } from "../shared.ts";
import { kidsOf, type SurfaceGraph } from "./graph.ts";

export function checkSteppers(g: SurfaceGraph): void {
  const { components, byId, parentOf, issues } = g;
  const perForm = new Set<string>();
  components.forEach((c, i) => {
    if (c.component !== "Stepper") return;
    const at = `/components/${i}`;
    const parentId = parentOf.get(c.id);
    const parent = parentId === undefined ? undefined : byId.get(parentId)?.c;
    if (parent?.component !== "Form")
      issues.push({
        path: at,
        message:
          "a Stepper splits a Form into steps: put it directly inside the Form, with each step a Fieldset",
      });
    else if (perForm.has(parent.id))
      issues.push({ path: at, message: `"${parent.id}" already has a Stepper: one per Form` });
    else if (isObj(parent.props) && parent.props.purpose === "newsletter")
      issues.push({
        path: at,
        message: "a newsletter Form has at most four fields: no steps",
      });
    if (parent?.component === "Form") perForm.add(parent.id);
    const steps = kidsOf(c).length;
    if (steps < STEPPER_STEPS.min || steps > STEPPER_STEPS.max)
      issues.push({
        path: `${at}/children`,
        message: `a Stepper has ${STEPPER_STEPS.min} to ${STEPPER_STEPS.max} steps (this one has ${steps})`,
      });
  });
}
