// @vitest-environment happy-dom
/**
 * RFC-0053 P6b: TextArea, DateField and Fieldset in local mode. The two fields are native controls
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
  dispatchEvent(event: unknown): boolean;
}
const dom = globalThis as unknown as {
  document: { body: { innerHTML: string; querySelector(s: string): El | null } };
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
