/**
 * RFC-0053 §1 stage B (RFC-0057): the Form primitive's form-mode rules (`checks/forms.ts`), form
 * mode itself (`form-mode.ts`) and what it changes elsewhere: fields in a Form are written out and
 * may start empty, and a surface whose only fields are in Forms needs no interaction runtime.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  checkSurface,
  createCatalog,
  formMembers,
  formModeIds,
  isInteractive,
  MAX_FORM_FIELDS,
} from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog", major: 1 });

const FORM = {
  id: "root",
  component: "Form",
  props: {
    purpose: "contact",
    submitLabel: "Send message",
    successMessage: "Thanks, we answer within two days.",
    privacyHref: "/privacy",
  },
};

const surface = (components: readonly object[], data?: object) =>
  ({
    id: "sec_a",
    kind: "surface",
    catalog: "blog@1",
    components,
    ...(data ? { data } : {}),
  }) as never;

/** A Form holding `fields` (and their components) under the root. */
const form = (fields: readonly SurfaceComponent[], props: object = {}) => [
  { ...FORM, props: { ...FORM.props, ...props }, children: fields.map((f) => f.id) },
  ...fields,
];

const issues = (components: readonly object[], data?: object) =>
  checkSurface(surface(components, data), catalog).issues.map((i) => `${i.path} ${i.message}`);

const email = {
  id: "email",
  component: "TextField",
  props: { label: "Email", name: "email", kind: "email", value: "" },
};
const message = {
  id: "msg",
  component: "TextArea",
  props: { label: "Message", name: "message", required: true },
};

describe("Form (RFC-0053 §1 stage B)", () => {
  it("accepts a contact form: named, written-out fields that may start empty", () => {
    expect(issues(form([email, message]))).toEqual([]);
    expect(
      issues(
        form([
          { id: "g", component: "Stack", children: ["h", "t", "set"] },
          { id: "h", component: "Heading", props: { text: "Write to us", level: 2 } },
          { id: "t", component: "Text", props: { text: "We answer within two days." } },
          { id: "set", component: "Fieldset", props: { label: "You" }, children: ["n", "e"] },
          {
            id: "n",
            component: "TextField",
            props: { label: "Name", name: "name", autocomplete: "name" },
          },
          {
            id: "e",
            component: "TextField",
            props: { label: "Email", name: "email", kind: "email" },
          },
          {
            id: "size",
            component: "Select",
            props: { label: "Team", name: "team", options: ["1–5", "6+"], value: "1–5" },
          },
          {
            id: "n2",
            component: "NumberField",
            props: { label: "Guests", name: "guests", min: 1, max: 9 },
          },
          { id: "day", component: "DateField", props: { label: "Day", name: "day" } },
          { id: "ok", component: "Checkbox", props: { label: "Call me back", name: "call" } },
          {
            id: "sw",
            component: "Switch",
            props: { label: "Vegetarian", name: "veg", checked: false },
          },
          {
            id: "how",
            component: "RadioGroup",
            props: {
              label: "How",
              name: "how",
              options: [
                { value: "a", label: "A" },
                { value: "b", label: "B" },
              ],
            },
          },
          {
            id: "why",
            component: "CheckboxGroup",
            props: {
              label: "Why",
              name: "why",
              value: [],
              options: [
                { value: "a", label: "A" },
                { value: "b", label: "B" },
              ],
            },
          },
        ]).map((c) =>
          c.id === "root"
            ? { ...c, children: ["g", "size", "n2", "day", "ok", "sw", "how", "why"] }
            : c,
        ),
      ),
    ).toEqual([]);
  });

  it("still asks a field outside a Form to be bound", () => {
    expect(
      issues([
        { id: "root", component: "Stack", children: ["f", "x"] },
        ...form([email]).map((c) => (c.id === "root" ? { ...c, id: "f" } : c)),
        { id: "x", component: "TextField", props: { label: "Loose", value: "" } },
      ]),
    ).toEqual([
      '/components/3/props/value bind it to the surface\'s data: {"path":"/…"} (the reader\'s input is written there)',
    ]);
  });

  it("checks the Form's own props: purpose, paths, lengths", () => {
    expect(issues(form([email], { purpose: "survey" }))[0]).toMatch(
      /^\/components\/0\/props\/purpose /,
    );
    expect(issues(form([email], { privacyHref: "https://evil.example/p" }))[0]).toMatch(
      /props\/privacyHref a path on this site/,
    );
    expect(issues(form([email], { redirect: "//evil.example" }))[0]).toMatch(
      /props\/redirect a path on this site/,
    );
    expect(issues(form([email], { submitLabel: "x".repeat(41) }))[0]).toMatch(/props\/submitLabel/);
    const { privacyHref: _, ...noPrivacy } = FORM.props;
    expect(issues([{ ...FORM, props: noPrivacy, children: ["email"] }, email])).toEqual([
      "/components/0/props/privacyHref required",
    ]);
  });

  it("holds only layout, text and 1–30 fields, never a Button, Link, overlay or Form", () => {
    expect(issues(form([]))).toEqual([
      "/components/0/children a Form holds 1 to 30 fields (this one has 0)",
    ]);
    const many = Array.from({ length: MAX_FORM_FIELDS + 1 }, (_, i) => ({
      id: `f${i}`,
      component: "TextField",
      props: { label: `Field ${i}`, name: `f${i}` },
    }));
    expect(issues(form(many))).toEqual([
      "/components/0/children a Form holds 1 to 30 fields (this one has 31)",
    ]);
    const out = issues(
      form([
        email,
        { id: "b", component: "Button", props: { label: "Send" } },
        { id: "l", component: "Link", props: { label: "Help", href: "/help" } },
        { id: "inner", component: "Form", props: FORM.props, children: ["e2"] },
        { id: "e2", component: "TextField", props: { label: "Again", name: "again" } },
      ]).map((c) => (c.id === "root" ? { ...c, children: ["email", "b", "l", "inner"] } : c)),
    );
    expect(out).toContain(
      '/components/2/component a Form holds only Stack, Grid, Fieldset, Heading, Text, Stepper and fields: "b" is a Button (the Form draws its own send button)',
    );
    expect(out).toContain(
      '/components/3/component a Form holds only Stack, Grid, Fieldset, Heading, Text, Stepper and fields: "l" is a Link (the Form draws its own send button)',
    );
    expect(out).toContain("/components/4/component a Form never holds another Form");
  });

  it("may sit in a Dialog", () => {
    expect(
      issues([
        { id: "root", component: "Stack", children: ["open", "d"] },
        {
          id: "open",
          component: "Button",
          props: { label: "Write to us", onClick: { action: "open", target: "d" } },
        },
        { id: "d", component: "Dialog", props: { title: "Write to us" }, children: ["f"] },
        { ...FORM, id: "f", children: ["email"] },
        email,
      ]),
    ).toEqual([]);
  });

  it("needs a unique name on every field", () => {
    expect(issues(form([{ ...email, props: { label: "Email", kind: "email" } }, message]))).toEqual(
      [
        "/components/1/props/name a field in a Form needs a name, the key its answer is sent under (lowercase letters, digits and _, e.g. email)",
      ],
    );
    expect(
      issues(form([email, { ...message, props: { ...message.props, name: "email" } }])),
    ).toEqual([
      '/components/2/props/name "email" already names "email" in this Form: one name per field',
    ]);
    expect(issues(form([{ ...email, props: { ...email.props, name: "website" } }]))).toEqual([
      "/components/1/props/name another name: website is reserved",
    ]);
  });

  it("refuses bindings, computed values and visible inside a Form", () => {
    const out = issues(
      form([
        { ...email, props: { ...email.props, value: { path: "/email" } } },
        {
          id: "t",
          component: "Text",
          props: { text: { path: "/hint" } },
          visible: { path: "/show" },
        },
      ]),
      { email: "", hint: "Hi", show: true },
    );
    expect(out).toEqual([
      "/components/1/props/value inside a Form everything is written out, never bound or computed: the published page is what a post is checked against",
      "/components/2/visible everything in a Form is shown: a hidden field would still be asked for",
      "/components/2/props/text inside a Form everything is written out, never bound or computed: the published page is what a post is checked against",
    ]);
    expect(
      issues(
        form([email], { successMessage: { call: "concat", args: { values: ["a", "b"] } } }),
      )[0],
    ).toMatch(/^\/components\/0\/props\/successMessage inside a Form everything is written out/);
  });

  it("ticks nothing in advance", () => {
    const out = issues(
      form([
        { id: "a", component: "Checkbox", props: { label: "News", name: "news", checked: true } },
        { id: "b", component: "Switch", props: { label: "Call", name: "call", checked: true } },
        {
          id: "c",
          component: "CheckboxGroup",
          props: {
            label: "Why",
            name: "why",
            value: ["a"],
            options: [
              { value: "a", label: "A" },
              { value: "b", label: "B" },
            ],
          },
        },
      ]),
    );
    expect(out).toEqual([
      "/components/1/props/checked nothing is ticked in advance in a Form: start it at false, the reader ticks it",
      "/components/2/props/checked nothing is ticked in advance in a Form: start it at false, the reader ticks it",
      "/components/3/props/value nothing is ticked in advance in a Form: start it at [], the reader ticks it",
    ]);
  });

  it("refuses words that ask for credentials, payment or identity data, anywhere in it", () => {
    const refused = (c: SurfaceComponent, props?: object) =>
      checkSurface(surface(form([c], props)), catalog).issues.filter(
        (i) => i.reason === "form_sensitive_text",
      );
    const field = (props: object) => ({
      id: "x",
      component: "TextField",
      props: { label: "Name", name: "name", ...props },
    });
    for (const [props, word] of [
      [{ label: "Şifreniz" }, "sifre"],
      [{ label: "Card number" }, "card number"],
      [{ help: "We never store your PASSWORD" }, "password"],
      [{ placeholder: "IBAN-Nummer" }, "iban"],
      [{ name: "card_number" }, "card number"],
      [{ label: "Your PIN" }, "pin"],
    ] as const) {
      const hit = refused(field(props));
      expect(hit, JSON.stringify(props)).toHaveLength(1);
      expect(hit[0]?.message).toContain(`"${word}" is refused here`);
    }
    expect(refused(field({ label: "Your PIN" }))[0]?.message).toContain('write "postal code"');
    expect(refused(field({}), { submitLabel: "Log in" })[0]?.path).toBe(
      "/components/0/props/submitLabel",
    );
    expect(
      refused({
        id: "x",
        component: "RadioGroup",
        props: {
          label: "Pay by",
          name: "pay",
          options: [
            { value: "a", label: "Credit card" },
            { value: "b", label: "Cash" },
          ],
        },
      })[0]?.path,
    ).toBe("/components/1/props/options");
    // Words that only look alike pass: whole words, and the privacy path is not text.
    expect(
      refused(field({ label: "Spinning class", help: "Logins are not needed" }), {
        privacyHref: "/password-policy",
      }),
    ).toEqual([]);
  });

  it("leaves fields outside a Form to local mode: no name needed, no deny-list", () => {
    expect(
      issues(
        [
          {
            id: "root",
            component: "TextField",
            props: { label: "Password strength test", value: { path: "/p" } },
          },
        ],
        { p: "" },
      ),
    ).toEqual([]);
  });
});

describe("form mode", () => {
  const components = [
    { id: "root", component: "Stack", children: ["f", "calc"] },
    { id: "f", component: "Form", props: FORM.props, children: ["set"] },
    { id: "set", component: "Fieldset", props: { label: "You" }, children: ["e"] },
    { ...email, id: "e" },
    { id: "calc", component: "NumberField", props: { label: "Kg", value: { path: "/kg" } } },
  ] as SurfaceComponent[];

  it("lists what each Form holds, at any depth, and ends on loops", () => {
    expect([...formMembers(components)]).toEqual([["f", ["set", "e"]]]);
    expect([...formModeIds(components)]).toEqual(["set", "e"]);
    const loop = [
      { id: "f", component: "Form", children: ["a"] },
      { id: "a", component: "Stack", children: ["f", "a", "b"] },
      { id: "b", component: "Stack", children: ["a"] },
    ] as SurfaceComponent[];
    expect(formMembers(loop).get("f")).toEqual(["a", "b"]);
  });

  it("needs no interaction runtime for a Form's fields alone", () => {
    expect(isInteractive({ components: components.slice(0, 4) } as never)).toBe(false);
    expect(isInteractive({ components } as never)).toBe(true);
  });
});

describe("a newsletter Form (RFC-0057 §8, P8c)", () => {
  const required = { ...email, props: { ...email.props, required: true } };
  const name = {
    id: "name",
    component: "TextField",
    props: { label: "Name", name: "name", autocomplete: "given-name" },
  };
  const news = { purpose: "newsletter", submitLabel: "Sign up" };

  it("holds one required email field and at most four fields", () => {
    expect(issues(form([required, name], news))).toEqual([]);
    expect(issues(form([email], news))).toEqual([
      "/components/1/props/required a newsletter Form's email field is required: set required to true",
    ]);
    expect(issues(form([name], news))).toEqual([
      '/components/0/children a newsletter Form has exactly one TextField of kind "email", where the confirmation link is mailed (this one has 0)',
    ]);
    const more = ["a", "b", "c", "d"].map((n) => ({
      ...name,
      id: n,
      props: { ...name.props, name: n },
    }));
    expect(issues(form([required, ...more], news))).toEqual([
      "/components/0/children a newsletter Form holds at most 4 fields (this one has 5): the confirmation link carries every answer",
    ]);
    expect(issues(form([required, message], news))).toEqual([
      "/components/2/component a newsletter Form has no TextArea: ask for a name or a topic, not a message",
    ]);
    // the same fields are fine in a contact Form
    expect(issues(form([email, message]))).toEqual([]);
  });
});
