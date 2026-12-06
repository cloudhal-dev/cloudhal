// @vitest-environment happy-dom
/**
 * RFC-0053 P6b: TextArea, DateField, Fieldset and (P6b-2) CheckboxGroup in local mode. The two fields are native controls
 * inside their label, with help and error tied by `aria-describedby`; bound with `value: {path}`,
 * the interaction runtime writes what the reader types or picks, and `daysBetween`/`age` compute
 * with a picked day. Fieldset is a native fieldset named by its legend.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";
import { renderSurface } from "../src/surfaces.ts";

interface El {
  textContent: string | null;
  value: string;
  checked: boolean;
  disabled: boolean;
  dispatchEvent(event: unknown): boolean;
}
const dom = globalThis as unknown as {
  document: {
    body: {
      innerHTML: string;
      querySelector(s: string): El | null;
      querySelectorAll(s: string): Iterable<El>;
    };
  };
  Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
};

const surface = (components: SurfaceComponent[], data?: Record<string, unknown>) =>
  ({
    id: "sec_forms000001",
    kind: "surface",
    catalog: "blog@1",
    components,
    ...(data ? { data } : {}),
  }) as SurfaceSection;
const one = (component: string, props: Record<string, unknown>, data?: Record<string, unknown>) =>
  renderSurface(surface([{ id: "root", component, props }] as SurfaceComponent[], data));

const ID = "ch-sec_forms000001-root";

describe("TextArea (RFC-0053 §1)", () => {
  it("draws a native textarea in its label, with rows, maxlength, help and the value escaped", () => {
    const html = one(
      "TextArea",
      {
        label: "Notes",
        value: { path: "/n" },
        rows: 6,
        placeholder: "Anything else?",
        help: "Kept in this browser.",
      },
      { n: "<b>hi</b>\nthere" },
    );
    expect(html).toContain(
      `<label data-slot="text-area"><span data-slot="text-area-label">Notes</span><textarea data-slot="text-area-input" id="${ID}" rows="6" maxlength="5000" placeholder="Anything else?" data-ch-model="/n" aria-describedby="${ID}-help">\n&lt;b&gt;hi&lt;/b&gt;\nthere</textarea><span data-slot="text-area-help" id="${ID}-help">Kept in this browser.</span></label>`,
    );
  });

  it("starts at 4 rows, takes maxLength, and shows the error while invalid", () => {
    const html = one(
      "TextArea",
      {
        label: "Bio",
        value: { path: "/b" },
        maxLength: 280,
        invalid: true,
        error: "Write a line or two.",
      },
      { b: "" },
    );
    expect(html).toContain('rows="4" maxlength="280"');
    // out of range, the node is refused before it is drawn
    expect(one("TextArea", { label: "Bio", value: { path: "/b" }, rows: 40 }, { b: "" })).toContain(
      'data-reason="props"',
    );
    expect(html).toContain(`aria-describedby="${ID}-error" aria-invalid="true"`);
    expect(html).toContain(
      `<span data-slot="text-area-error" id="${ID}-error">Write a line or two.</span>`,
    );
  });

  it("is a local input: the runtime writes what the reader types, line breaks kept", () => {
    dom.document.body.innerHTML = renderSurface(
      surface(
        [
          { id: "root", component: "Stack", children: ["notes", "echo"] },
          { id: "notes", component: "TextArea", props: { label: "Notes", value: { path: "/n" } } },
          { id: "echo", component: "Text", props: { text: { path: "/n" } } },
        ] as SurfaceComponent[],
        { n: "" },
      ),
    );
    new Function(SURFACE_SCRIPT.code)();
    const box = dom.document.body.querySelector("textarea") as El;
    box.value = "one\ntwo";
    box.dispatchEvent(new dom.Event("input", { bubbles: true }));
    expect(dom.document.body.querySelector('[data-slot="text"]')?.textContent).toContain(
      "one\ntwo",
    );
    dom.document.body.innerHTML = "";
  });
});

describe("DateField (RFC-0053 §1)", () => {
  it("draws a native date input in its label, with real days only as value, min and max", () => {
    const html = one(
      "DateField",
      { label: "Date of birth", value: { path: "/d" }, min: "1900-01-01", max: "2026-12-31" },
      { d: "1990-05-17" },
    );
    expect(html).toContain(
      `<label data-slot="date-field"><span data-slot="date-field-label">Date of birth</span><input data-slot="date-field-input" type="date" id="${ID}" min="1900-01-01" max="2026-12-31" value="1990-05-17" data-ch-model="/d"></label>`,
    );
    // data that is not a day is drawn as no day; a min or max that is not one is refused
    expect(one("DateField", { label: "Day", value: { path: "/d" } }, { d: '"><b>' })).toContain(
      'value=""',
    );
    expect(
      one("DateField", { label: "Day", value: { path: "/d" }, max: "2026-02-30" }, { d: "" }),
    ).toContain('data-reason="props"');
  });

  it("computes an age from the picked day with the reader's today", () => {
    dom.document.body.innerHTML = renderSurface(
      surface(
        [
          { id: "root", component: "Stack", children: ["born", "age"] },
          { id: "born", component: "DateField", props: { label: "Born", value: { path: "/b" } } },
          {
            id: "age",
            component: "Text",
            props: {
              text: {
                call: "age",
                args: { birth: { path: "/b" }, on: "2026-12-06" },
              },
            },
          },
        ] as SurfaceComponent[],
        { b: "" },
      ),
    );
    new Function(SURFACE_SCRIPT.code)();
    const input = dom.document.body.querySelector('input[type="date"]') as El;
    input.value = "2000-12-07";
    input.dispatchEvent(new dom.Event("change", { bubbles: true }));
    expect(dom.document.body.querySelector('[data-slot="text"]')?.textContent).toContain("25");
    dom.document.body.innerHTML = "";
  });
});

describe("Fieldset (RFC-0053 §1)", () => {
  it("is a native fieldset named by its legend, described by its help, around its fields", () => {
    const html = renderSurface(
      surface(
        [
          {
            id: "root",
            component: "Fieldset",
            props: { label: "Trip", help: "Both days are included." },
            children: ["from"],
          },
          { id: "from", component: "DateField", props: { label: "From", value: { path: "/f" } } },
        ] as SurfaceComponent[],
        { f: "" },
      ),
    );
    expect(html).toContain(
      `<fieldset data-slot="fieldset" aria-describedby="${ID}-help"><legend data-slot="fieldset-label">Trip</legend><span data-slot="fieldset-help" id="${ID}-help">Both days are included.</span><div data-slot="fieldset-content">`,
    );
    expect(html).toContain('data-slot="date-field"');
  });
});

describe("CheckboxGroup (RFC-0053 §1)", () => {
  const OPTIONS = [
    { value: "cheese", label: "Cheese" },
    { value: "olives", label: "Olives" },
    { value: "basil", label: "Basil" },
  ];

  it("is a fieldset of native checkboxes, ticked from the bound list, disabled past maxItems", () => {
    const html = one(
      "CheckboxGroup",
      {
        label: "Toppings",
        value: { path: "/t" },
        options: OPTIONS,
        maxItems: 1,
        help: "Pick one.",
      },
      { t: ["olives"] },
    );
    const box = (v: string, state: string) =>
      `<input data-slot="checkbox-group-input" type="checkbox" value="${v}"${state} data-ch-model="/t" data-ch-many="1">`;
    expect(html).toContain(
      `<fieldset data-slot="checkbox-group" aria-describedby="${ID}-help"><legend data-slot="checkbox-group-label">Toppings</legend><span data-slot="checkbox-group-options"><label data-slot="checkbox-group-option">${box("cheese", " disabled")}<span>Cheese</span></label><label data-slot="checkbox-group-option">${box("olives", " checked")}<span>Olives</span></label>`,
    );
    expect(html).toContain(
      `<span data-slot="checkbox-group-help" id="${ID}-help">Pick one.</span>`,
    );
  });

  it("writes the ticked values in the options' order and keeps maxItems in the browser", () => {
    dom.document.body.innerHTML = renderSurface(
      surface(
        [
          { id: "root", component: "Stack", children: ["g", "n"] },
          {
            id: "g",
            component: "CheckboxGroup",
            props: { label: "Toppings", value: { path: "/t" }, options: OPTIONS, maxItems: 2 },
          },
          {
            id: "n",
            component: "Text",
            props: { text: { call: "length", args: { value: { path: "/t" } } } },
          },
        ] as SurfaceComponent[],
        { t: [] },
      ),
    );
    new Function(SURFACE_SCRIPT.code)();
    const boxes = [...dom.document.body.querySelectorAll('input[type="checkbox"]')];
    const count = () => dom.document.body.querySelector('[data-slot="text"]')?.textContent;
    const tick = (b: El | undefined) => {
      if (!b) return;
      b.checked = !b.checked;
      b.dispatchEvent(new dom.Event("change", { bubbles: true }));
    };
    tick(boxes[2]);
    tick(boxes[0]);
    expect(count()).toContain("2");
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [true, false],
      [false, true],
      [true, false],
    ]);
    tick(boxes[2]);
    expect(count()).toContain("1");
    expect(boxes[1]?.disabled).toBe(false);
    dom.document.body.innerHTML = "";
  });
});

describe("name, required and autocomplete on every field (RFC-0053 §1, P6c)", () => {
  const drawn = (
    component: string,
    props: Record<string, unknown>,
    data: Record<string, unknown>,
  ) => one(component, { name: "field", ...props }, data);

  it("draws required and the autocomplete token, and never the name, in local mode", () => {
    const text = drawn(
      "TextField",
      {
        label: "Email",
        value: { path: "/e" },
        kind: "email",
        required: true,
        autocomplete: "email",
        minLength: 3,
      },
      { e: "" },
    );
    expect(text).toContain(
      `<input class="ch-input" data-slot="text-field-input" type="email" id="${ID}" minlength="3" maxlength="500" value="" data-ch-model="/e" required autocomplete="email">`,
    );
    expect(text).not.toContain('name="field"');
    for (const kind of ["tel", "url"])
      expect(drawn("TextField", { label: "X", value: { path: "/e" }, kind }, { e: "" })).toContain(
        `type="${kind}"`,
      );
    expect(
      drawn(
        "DateField",
        { label: "Born", value: { path: "/b" }, required: true, autocomplete: "bday" },
        { b: "" },
      ),
    ).toContain('data-ch-model="/b" required autocomplete="bday">');
    expect(
      drawn(
        "TextArea",
        { label: "Notes", value: { path: "/n" }, minLength: 10, autocomplete: "off" },
        { n: "" },
      ),
    ).toContain('rows="4" minlength="10" maxlength="5000" data-ch-model="/n" autocomplete="off">');
    expect(
      drawn(
        "Select",
        {
          label: "Country",
          value: { path: "/c" },
          options: ["TR", "DE"],
          required: true,
          autocomplete: "country-name",
        },
        { c: "TR" },
      ),
    ).toContain('data-ch-model="/c" required autocomplete="country-name">');
  });

  it("draws required alone on checkboxes, radios and switches, and nothing on a CheckboxGroup", () => {
    const radios = drawn(
      "RadioGroup",
      {
        label: "Size",
        value: { path: "/s" },
        options: [
          { value: "s", label: "S" },
          { value: "m", label: "M" },
        ],
        required: true,
      },
      { s: "s" },
    );
    expect(radios.match(/ required>/g)).toHaveLength(2);
    expect(
      drawn("Checkbox", { label: "Agree", checked: { path: "/a" }, required: true }, { a: false }),
    ).toContain('data-ch-model="/a" required>');
    expect(
      drawn("Switch", { label: "On", checked: { path: "/o" }, required: true }, { o: false }),
    ).toContain('data-ch-model="/o" required>');
    const group = drawn(
      "CheckboxGroup",
      {
        label: "Extras",
        value: { path: "/x" },
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
        required: true,
      },
      { x: [] },
    );
    expect(group).toContain('data-slot="checkbox-group"');
    expect(group).not.toContain(" required");
  });

  it("refuses a name outside the pattern, and an autocomplete token outside the list", () => {
    for (const props of [
      { name: "Email" },
      { name: "1st" },
      { autocomplete: "cc-number" },
      { autocomplete: "current-password" },
    ])
      expect(
        one("TextField", { label: "X", value: { path: "/e" }, ...props }, { e: "" }),
      ).toContain('data-reason="props"');
  });
});
