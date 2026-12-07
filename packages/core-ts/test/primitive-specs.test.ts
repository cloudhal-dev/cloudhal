/** RFC-0052 §1 (P1): the primitive specs, and what the catalog derives from them. */
import { describe, expect, it } from "vitest";
import { PRIMITIVES } from "../src/surfaces/catalog/index.ts";
import { SPECS } from "../src/surfaces/catalog/specs/index.ts";
import {
  FORM_CONTROLS,
  ICON_PROPS,
  INPUT_COMPONENTS,
  INPUT_MODEL,
  MODAL_OVERLAYS,
  OPENABLE,
  OVERLAY_COMPONENTS,
} from "../src/surfaces/catalog/traits.ts";
import { PRIMITIVE_META } from "../src/surfaces/catalog/version.ts";

/** The catalog's order before the specs (catalog 1.0); agents and the compat gate see it. */
const ORDER_1_0 = [
  "Stack",
  "Row",
  "Grid",
  "Columns",
  "Band",
  "Card",
  "Spacer",
  "Divider",
  "Heading",
  "Text",
  "Markdown",
  "Image",
  "Button",
  "Link",
  "Badge",
  "Stat",
  "Icon",
  "Quote",
  "List",
  "Toggle",
  "Select",
  "Slider",
  "Chart",
  "Table",
  "NumberField",
  "TextField",
  "Checkbox",
  "RadioGroup",
  "Tabs",
  "TabPanel",
  "Accordion",
  "Disclosure",
  "Scrolly",
  "Step",
  "ScrollProgress",
  "Marquee",
  "Counter",
  "Carousel",
  "Dialog",
  "Drawer",
  "Popover",
  "Tooltip",
  "Lightbox",
];

/** Primitives after 1.0, in the order they arrived (RFC-0055 and RFC-0053: catalog 1.2). */
const LATER = [
  "Pagination",
  "Breadcrumb",
  "Timeline",
  "Progress",
  "Meter",
  "Rating",
  "Avatar",
  "Switch",
  "Video",
  "TextArea",
  "DateField",
  "Fieldset",
  "CheckboxGroup",
  "Form",
  "Stepper",
];
const ORDER = [...ORDER_1_0, ...LATER];

describe("primitive specs", () => {
  it("keep PRIMITIVES' names and order", () => {
    expect(PRIMITIVES.map((p) => p.name)).toEqual(ORDER);
    expect(SPECS.map((s) => s.name)).toEqual(ORDER);
  });

  it("give PRIMITIVES only the catalog's fields", () => {
    for (const p of PRIMITIVES)
      for (const k of Object.keys(p))
        expect([
          "name",
          "title",
          "description",
          "category",
          "props",
          "children",
          "example",
        ]).toContain(k);
  });

  it("have unique kebab-case slots, a root part, and a frozen ch- class on every 1.0 root", () => {
    expect(SPECS).toHaveLength(ORDER.length);
    expect(new Set(SPECS.map((s) => s.slot)).size).toBe(SPECS.length);
    for (const s of SPECS) {
      expect(s.slot, s.name).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
      const root = s.parts.root;
      expect(root, s.name).toBeDefined();
      expect(root?.tag, s.name).toMatch(/^[a-z][a-z0-9]*$/);
      // RFC-0055 §1.2: primitives after 1.1 have no ch- classes; they style through data-slot.
      if (LATER.includes(s.name))
        for (const part of Object.values(s.parts)) expect(part.legacyClass, s.name).toBeUndefined();
      else
        for (const cls of root?.legacyClass?.split(" ") ?? [""])
          expect(cls, s.name).toMatch(/^ch-[a-z0-9_-]+$/);
      for (const [name, part] of Object.entries(s.parts)) {
        expect(name, s.name).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
        expect(part.tag, `${s.name}.${name}`).toMatch(/^[a-z][a-z0-9]*$/);
        for (const cls of part.legacyClass?.split(" ") ?? [])
          expect(cls, `${s.name}.${name}`).toMatch(/^ch-[a-z0-9_-]+$/);
      }
    }
    expect(SPECS.find((s) => s.name === "TabPanel")?.slot).toBe("tabs-panel");
  });

  it("derive PRIMITIVE_META with today's values", () => {
    expect(Object.keys(PRIMITIVE_META)).toEqual(ORDER);
    for (const name of ORDER_1_0)
      expect(PRIMITIVE_META[name]).toEqual({ since: "1.0", stability: "stable" });
    expect(PRIMITIVE_META.Pagination).toEqual({ since: "1.2", stability: "experimental" });
  });

  it("derive the trait sets with today's members", () => {
    expect(ICON_PROPS).toEqual({
      Icon: "name",
      Button: "icon",
      Badge: "icon",
      Stat: "icon",
      List: "marker",
    });
    expect([...OVERLAY_COMPONENTS]).toEqual(["Dialog", "Drawer", "Popover", "Tooltip", "Lightbox"]);
    expect([...OPENABLE]).toEqual(["Dialog", "Drawer", "Popover", "Lightbox"]);
    expect([...MODAL_OVERLAYS]).toEqual(["Dialog", "Drawer", "Lightbox"]);
    expect([...INPUT_COMPONENTS]).toEqual([
      "Toggle",
      "Select",
      "Slider",
      "NumberField",
      "TextField",
      "Checkbox",
      "RadioGroup",
      "Switch",
      "TextArea",
      "DateField",
      "CheckboxGroup",
    ]);
    expect(INPUT_MODEL).toEqual({
      NumberField: "value",
      TextField: "value",
      Checkbox: "checked",
      RadioGroup: "value",
      Switch: "checked",
      TextArea: "value",
      DateField: "value",
      CheckboxGroup: "value",
    });
    expect([...FORM_CONTROLS]).toEqual([
      "Select",
      "NumberField",
      "TextField",
      "Checkbox",
      "RadioGroup",
      "Switch",
      "TextArea",
      "DateField",
      "CheckboxGroup",
    ]);
  });
});
