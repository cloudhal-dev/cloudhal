/**
 * RFC-0053 §1 stage C (P8d): a Stepper stands directly in a Form, one per Form, never in a
 * newsletter Form, with 2 to 8 steps that are Fieldsets (`checks/stepper.ts`).
 */
import { describe, expect, it } from "vitest";
import { checkSurface, createCatalog, formModeIds } from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog", major: 1 });

const FORM_PROPS = {
  purpose: "quote",
  submitLabel: "Ask for a quote",
  successMessage: "Thanks, we answer within two days.",
  privacyHref: "/privacy",
};

/** A Fieldset step `n` holding one named field. */
const step = (n: number) => [
  { id: `s${n}`, component: "Fieldset", props: { label: `Step ${n}` }, children: [`f${n}`] },
  { id: `f${n}`, component: "TextField", props: { label: `Field ${n}`, name: `field_${n}` } },
];
const steps = (count: number) => Array.from({ length: count }, (_, i) => step(i + 1)).flat();
const ids = (count: number) => Array.from({ length: count }, (_, i) => `s${i + 1}`);

const issues = (components: readonly object[]) =>
  checkSurface(
    { id: "sec_a", kind: "surface", catalog: "blog@1", components } as never,
    catalog,
  ).issues.map((i) => `${i.path} ${i.message}`);

const formWith = (count: number, props: object = {}) => [
  { id: "root", component: "Form", props: { ...FORM_PROPS, ...props }, children: ["st"] },
  { id: "st", component: "Stepper", props: { label: "Quote steps" }, children: ids(count) },
  ...steps(count),
];

describe("Stepper (RFC-0053 §1 stage C)", () => {
  it("accepts 2 to 8 Fieldset steps directly in a Form", () => {
    expect(issues(formWith(2))).toEqual([]);
    expect(issues(formWith(8))).toEqual([]);
  });

  it("keeps every step's fields in form mode: the Form's one post carries them all", () => {
    const ids = formModeIds(formWith(3) as never);
    expect(["f1", "f2", "f3"].every((id) => ids.has(id))).toBe(true);
  });

  it("refuses fewer than 2 or more than 8 steps", () => {
    expect(issues(formWith(1))).toContain(
      "/components/1/children a Stepper has 2 to 8 steps (this one has 1)",
    );
    expect(issues(formWith(9))).toContain(
      "/components/1/children a Stepper has 2 to 8 steps (this one has 9)",
    );
  });

  it("refuses a step that is not a Fieldset", () => {
    const comps = formWith(2);
    (comps[1] as { children: string[] }).children = ["s1", "f2"];
    comps.splice(4, 1);
    expect(issues(comps).some((m) => m.startsWith("/components/1/children/1"))).toBe(true);
  });

  it("stands directly in a Form, never outside one or deeper", () => {
    const outside = [
      { id: "root", component: "Stack", children: ["st"] },
      { id: "st", component: "Stepper", children: ["s1", "s2"] },
      ...steps(2),
    ];
    const message =
      "/components/1 a Stepper splits a Form into steps: put it directly inside the Form, with each step a Fieldset";
    expect(issues(outside)).toContain(message);
    const deeper = [
      { id: "root", component: "Form", props: FORM_PROPS, children: ["stack"] },
      { id: "stack", component: "Stack", children: ["st"] },
      { id: "st", component: "Stepper", children: ["s1", "s2"] },
      ...steps(2),
    ];
    expect(issues(deeper)).toContain(message.replace("/components/1", "/components/2"));
  });

  it("is one per Form, and never in a newsletter Form", () => {
    const two = [
      { id: "root", component: "Form", props: FORM_PROPS, children: ["a", "b"] },
      { id: "a", component: "Stepper", children: ["s1", "s2"] },
      { id: "b", component: "Stepper", children: ["s3", "s4"] },
      ...steps(4),
    ];
    expect(issues(two)).toContain('/components/2 "root" already has a Stepper: one per Form');
    const signup = [
      {
        id: "root",
        component: "Form",
        props: { ...FORM_PROPS, purpose: "newsletter" },
        children: ["st"],
      },
      { id: "st", component: "Stepper", children: ["s1", "s2"] },
      { id: "s1", component: "Fieldset", props: { label: "You" }, children: ["e"] },
      { id: "s2", component: "Fieldset", props: { label: "More" }, children: ["n"] },
      {
        id: "e",
        component: "TextField",
        props: { label: "Email", name: "email", kind: "email", required: true },
      },
      { id: "n", component: "TextField", props: { label: "Name", name: "name" } },
    ];
    expect(issues(signup)).toContain(
      "/components/1 a newsletter Form has at most four fields: no steps",
    );
  });
});
