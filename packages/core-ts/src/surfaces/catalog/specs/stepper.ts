/**
 * RFC-0053 §1 stage C (catalog 1.2; kept by RFC-0057 §8): `Stepper` splits a long Form into steps
 * the reader goes through one at a time. Its children are the steps, each a `Fieldset` whose legend
 * names the step. It lives directly in a Form (`checks/stepper.ts`) and sends nothing itself: the
 * Form's one post carries every step's answers. Without scripts every step shows, one under the
 * other, and the Form posts as usual; the `stepper` runtime module shows one step at a time, checks
 * a step's fields before the next, and keeps the Form's send button for the last step.
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** How many steps a Stepper has (RFC-0053 §1: a short form needs none). */
export const STEPPER_STEPS = { min: 2, max: 8 } as const;

export const STEPPER = definePrimitive({
  name: "Stepper",
  title: { en: "Form steps", tr: "Form adımları" },
  description: {
    en: "Splits a long Form into steps shown one at a time; its children are 2 to 8 Fieldsets, one per step, named by their labels. Only directly inside a Form.",
    tr: "Uzun bir Formu birer birer gösterilen adımlara böler; çocukları adım başına bir tane olmak üzere 2–8 Fieldset'tir, adları etiketleridir. Yalnızca doğrudan bir Formun içinde.",
  },
  category: "layout",
  props: schema({
    label: {
      ...label(60),
      description: {
        en: "What the steps lead to, read by screen readers with the list of steps (e.g. Booking steps).",
        tr: "Adımların neye vardığı; ekran okuyucular adım listesiyle birlikte okur (ör. Rezervasyon adımları).",
      },
    },
  }),
  children: ["Fieldset"],
  example: { props: { label: "Booking steps" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "lay-out",
    needs: ["split a long form into a few steps, one at a time"],
    not: "panels of content to switch between → Tabs; a short form → its fields in a Fieldset or two",
    aliases: ["FormSteps", "Wizard"],
    suggestFor: ["MultiStepForm", "FormWizard", "Steps"],
    cues: ["steps", "step by step", "wizard", "multi-step", "stages"],
  },
  docs: {
    summary:
      "The steps of one Form: each Fieldset child is a step named by its label; the reader goes forward once a step's fields are filled in, and sends on the last.",
    tier: "extended",
    topics: ["forms"],
    dont: [
      "Don't use a Stepper outside a Form, or two in one Form",
      "Don't split a form of a few fields into steps: one page reads faster",
      "Don't use a Stepper in a newsletter Form: it has at most four fields",
    ],
    a11y: "The steps are an ordered list named by label with the current step marked aria-current=step; a status line says which step of how many is shown; Back and Next are native buttons, and a step with a field the site sends back as invalid is shown and the field focused.",
    noJs: "Every step shows, one Fieldset under the other, and the Form posts as usual; the list of steps and the Back and Next buttons are hidden.",
  },
  slot: "stepper",
  runtime: "stepper",
  strings: ["stepperSteps", "stepperStatus", "stepperBack", "stepperNext"],
  parts: {
    root: { tag: "div" },
    steps: { tag: "ol" },
    step: { tag: "li", states: ["current", "complete"] },
    status: { tag: "p", role: "status" },
    content: { tag: "div" },
    nav: { tag: "div" },
    back: { tag: "button" },
    next: { tag: "button" },
  },
});
