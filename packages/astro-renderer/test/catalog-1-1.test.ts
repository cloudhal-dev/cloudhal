/**
 * RFC-0052 §6's other P3 upgrades (catalog 1.1, #413 P3b): each optional prop draws its markup, and
 * content without it draws as before. Accordion `exclusive`, Divider `decorative`, Dialog and
 * Drawer `description`, Select `placeholder`, Slider `valueText` (and the `slider` module that
 * static Sliders load), the field helper's `error`, Button's `pending` state, and the carousel's
 * `marker` part. The carousel module's `data-current` is in `gallery/parity.test.ts`, the slider
 * module's behaviour in `slider-client.test.ts`.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { type PrimitiveSpec, SPECS } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { en } from "../src/kit-strings/en.ts";
import { renderSurface } from "../src/surfaces.ts";

const section = (
  components: Record<string, unknown>[],
  data?: Record<string, unknown>,
): SurfaceSection => ({
  id: "sec_up11",
  kind: "surface",
  catalog: "blog@1",
  components: components as unknown as SurfaceComponent[] as SurfaceSection["components"],
  ...(data ? { data } : {}),
});
const draw = (components: Record<string, unknown>[], data?: Record<string, unknown>) =>
  renderSurface(section(components, data));
const spec = (name: string) => (SPECS as readonly PrimitiveSpec[]).find((s) => s.name === name);

describe("Accordion exclusive", () => {
  const accordion = (props?: Record<string, unknown>) =>
    draw([
      { id: "root", component: "Accordion", ...(props ? { props } : {}), children: ["a", "b"] },
      { id: "a", component: "Disclosure", props: { summary: "A" }, children: ["c"] },
      { id: "b", component: "Disclosure", props: { summary: "B", open: true } },
      { id: "c", component: "Accordion", children: ["d"] },
      { id: "d", component: "Disclosure", props: { summary: "Inner" } },
    ]);

  it("gives its own Disclosures the Accordion's scoped id as their name", () => {
    const html = accordion({ exclusive: true });
    expect(html).toContain(
      '<details class="ch-disclosure" data-slot="disclosure" name="ch-sec_up11-root"><summary',
    );
    expect(html).toContain(
      '<details class="ch-disclosure" data-slot="disclosure" name="ch-sec_up11-root" open>',
    );
    // A nested, non-exclusive Accordion's Disclosures stay independent.
    expect(html.match(/ name="/g)).toHaveLength(2);
  });

  it("draws as before without it, or with it false", () => {
    for (const html of [accordion(), accordion({ exclusive: false })]) {
      expect(html).not.toContain(" name=");
      expect(html).toContain('<details class="ch-disclosure" data-slot="disclosure"><summary');
    }
  });
});

describe("Divider decorative", () => {
  it("drops the separator role only when asked", () => {
    expect(draw([{ id: "root", component: "Divider", props: { decorative: true } }])).toContain(
      '<hr class="ch-divider" data-slot="divider" role="none">',
    );
    expect(draw([{ id: "root", component: "Divider" }])).toContain(
      '<hr class="ch-divider" data-slot="divider">',
    );
  });
});

describe("Dialog and Drawer description", () => {
  for (const name of ["Dialog", "Drawer"]) {
    const overlay = (props: Record<string, unknown>) =>
      draw([
        { id: "root", component: "Row", children: ["open", "it"] },
        {
          id: "open",
          component: "Button",
          props: { label: "Open", onClick: { action: "open", target: "it" } },
        },
        { id: "it", component: name, props, children: ["t"] },
        { id: "t", component: "Text", props: { text: "Body" } },
      ]);
    const slot = `${name.toLowerCase()}-description`;

    it(`${name}: names the description part with aria-describedby`, () => {
      const html = overlay({ title: "Terms", description: "What you agree to." });
      expect(html).toContain(
        'aria-labelledby="ch-sec_up11-it-title" aria-describedby="ch-sec_up11-it-description"><header',
      );
      expect(html).toContain(
        `</header><p data-slot="${slot}" id="ch-sec_up11-it-description">What you agree to.</p><div class="ch-dialog__body"`,
      );
    });

    it(`${name}: draws as before without one`, () => {
      const html = overlay({ title: "Terms" });
      expect(html).not.toContain("aria-describedby");
      expect(html).toContain('aria-labelledby="ch-sec_up11-it-title"><header');
      expect(html).toContain('</header><div class="ch-dialog__body"');
    });
  }
});

describe("Select placeholder", () => {
  const select = (value: string, placeholder?: string) =>
    draw([
      {
        id: "root",
        component: "Select",
        props: {
          label: "Size",
          options: ["S", "M"],
          value,
          ...(placeholder ? { placeholder } : {}),
        },
      },
    ]);

  it("is a first disabled option, selected while the value is none of the options", () => {
    expect(select("", "Choose a size")).toContain(
      '<select class="ch-select" data-slot="select-select"><option data-slot="select-placeholder" value="" disabled selected>Choose a size</option><option value="S">S</option>',
    );
    const chosen = select("M", "Choose a size");
    expect(chosen).toContain(
      '<option data-slot="select-placeholder" value="" disabled>Choose a size</option>',
    );
    expect(chosen).toContain('<option value="M" selected>M</option>');
  });

  it("draws as before without one", () => {
    expect(select("S")).toContain(
      '<select class="ch-select" data-slot="select-select"><option value="S" selected>S</option><option value="M">M</option></select>',
    );
  });
});

describe("Slider valueText and the slider module", () => {
  const SLIDER = `<script type="module" src="${clientModule("slider").path}"></script>`;
  const slider = (props: Record<string, unknown>, data?: Record<string, unknown>) =>
    draw(
      [{ id: "root", component: "Slider", props: { label: "Seats", min: 1, max: 50, ...props } }],
      data,
    );
  const words = {
    call: "pluralize",
    args: { count: { path: "/seats" }, one: "# seat", other: "# seats" },
  };

  it("says the value in words: aria-valuetext, and the output shows them", () => {
    const html = slider({ value: 5, valueText: "Five seats" });
    expect(html).toContain('value="5" aria-valuetext="Five seats"><output');
    expect(html).toContain('aria-hidden="true">Five seats</output>');
  });

  it("keeps a bound valueText in step through the runtime, then the module copies it", () => {
    const html = slider({ value: { path: "/seats" }, valueText: words }, { seats: 5 });
    expect(html).toContain('data-ch-model="/seats" aria-valuetext="5 seats"><output');
    expect(html).toContain(
      'data-ch-text="{&quot;call&quot;:&quot;pluralize&quot;,&quot;args&quot;:{&quot;count&quot;:{&quot;path&quot;:&quot;/seats&quot;},&quot;one&quot;:&quot;# seat&quot;,&quot;other&quot;:&quot;# seats&quot;}}" aria-hidden="true">5 seats</output>',
    );
    expect(html).toContain(SLIDER);
  });

  it("loads the module for a static Slider (#413 P2d), never for a bound one without words", () => {
    const fixed = slider({ value: 5 });
    expect(fixed).toContain(
      '<input type="range" min="1" max="50" step="1" value="5"><output class="ch-slider__value" data-slot="slider-value" aria-hidden="true">5</output>',
    );
    expect(fixed).toContain(SLIDER);
    const bound = slider({ value: { path: "/seats" } }, { seats: 5 });
    expect(bound).toContain(
      'data-ch-model="/seats"><output class="ch-slider__value" data-slot="slider-value" data-ch-text="{&quot;path&quot;:&quot;/seats&quot;}" aria-hidden="true">5</output>',
    );
    expect(bound).not.toContain("slider.1.js");
    expect(bound).not.toContain("aria-valuetext");
    expect(draw([{ id: "root", component: "Text", props: { text: "x" } }])).not.toContain(
      "slider.1.js",
    );
  });
});

describe("the field helper's error part", () => {
  const field = (props: Record<string, unknown>, data: Record<string, unknown> = { e: "x" }) =>
    draw(
      [
        {
          id: "root",
          component: "TextField",
          props: { label: "Email", value: { path: "/e" }, ...props },
        },
      ],
      data,
    );
  const ID = "ch-sec_up11-root";

  it("shows the error while the field is invalid, described after the help", () => {
    const html = field({ help: "Never shared.", invalid: true, error: "Enter an email." });
    expect(html).toContain(
      `aria-describedby="${ID}-help ${ID}-error" aria-invalid="true"><span class="ch-field__help" data-slot="text-field-help" id="${ID}-help">Never shared.</span><span data-slot="text-field-error" id="${ID}-error">Enter an email.</span></label>`,
    );
  });

  it("draws no error while the field is valid", () => {
    const html = field({ help: "Never shared.", error: "Enter an email." });
    expect(html).toContain(`aria-describedby="${ID}-help">`);
    expect(html).not.toContain("text-field-error");
  });

  it("keeps a bound check's error in the DOM, its text kept by the runtime (empty while valid)", () => {
    const html = field(
      { invalid: { path: "/bad" }, error: "Enter an email." },
      { e: "x", bad: false },
    );
    expect(html).toContain(
      `aria-describedby="${ID}-error" data-ch-invalid="{&quot;path&quot;:&quot;/bad&quot;}"><span data-slot="text-field-error" id="${ID}-error" data-ch-text="{&quot;call&quot;:&quot;if&quot;,&quot;args&quot;:{&quot;cond&quot;:{&quot;path&quot;:&quot;/bad&quot;},&quot;ifTrue&quot;:&quot;Enter an email.&quot;,&quot;ifFalse&quot;:&quot;&quot;}}"></span>`,
    );
    // A computed check reads as a condition that it gives true.
    const computed = field(
      { invalid: { call: "email", args: { value: { path: "/e" } } }, error: "Bad" },
      { e: "x" },
    );
    expect(computed).toContain(
      "{&quot;cond&quot;:{&quot;eq&quot;:[{&quot;call&quot;:&quot;email&quot;,&quot;args&quot;:{&quot;value&quot;:{&quot;path&quot;:&quot;/e&quot;}}},true]}",
    );
  });

  it("draws as before without an error", () => {
    expect(field({ help: "Never shared.", invalid: true })).toContain(
      `aria-describedby="${ID}-help" aria-invalid="true"><span class="ch-field__help" data-slot="text-field-help" id="${ID}-help">Never shared.</span></label>`,
    );
  });

  it("is declared on every field with invalid: help and error, by the spec", () => {
    for (const name of ["TextField", "NumberField"]) {
      expect(Object.keys(spec(name)?.parts ?? {})).toEqual(
        expect.arrayContaining(["help", "error"]),
      );
      expect(spec(name)?.props.properties.error).toBeDefined();
    }
  });
});

describe("Button pending and the carousel's marker (declared for runtimes)", () => {
  it("declares Button's pending state and its kit word", () => {
    expect(spec("Button")?.parts.root?.states).toEqual(["pending"]);
    expect(spec("Button")?.strings).toEqual(["sending"]);
    // The server always draws a button ready.
    const html = draw([{ id: "root", component: "Button", props: { label: "Go", href: "/go" } }]);
    expect(html).not.toContain("data-pending");
    expect(html).not.toContain("aria-busy");
  });

  it("names only kit words that en.ts has, in every spec", () => {
    const missing = (SPECS as readonly PrimitiveSpec[]).flatMap((s) =>
      (s.strings ?? []).filter((k) => !Object.hasOwn(en, k)).map((k) => `${s.name}: ${k}`),
    );
    expect(missing).toEqual([]);
  });

  it("declares the carousel's marker with its current state", () => {
    expect(spec("Carousel")?.parts.marker).toEqual({ tag: "a", states: ["current"] });
  });
});
