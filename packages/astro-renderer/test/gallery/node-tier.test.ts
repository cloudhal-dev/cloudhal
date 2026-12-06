/**
 * RFC-0052 §8, P2c: the quality matrix's Node tier over the generated gallery (`gallery.ts`): every
 * primitive's example and every enum and boolean flip, in each markup version, in `en`, `ar` and
 * `de`. Structure and ARIA: valid roles, idrefs that resolve, named controls, unique ids, slots and
 * `ch-` classes the specs declare, and no dead props. Words, purity and parity have their own
 * files. Findings that are real renderer bugs sit in the allowlists with a `bug:` reason.
 */
import { type MarkupVersion, type PrimitiveSpec, SPECS } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { slotName } from "../../src/surfaces/define.ts";
import { surfaceProblems } from "../../src/surfaces.ts";
import { ARIA_ROLES, accessibleName, all, idrefs, isInteractive, parse } from "./dom.ts";
import { galleryCases, MARKUPS, renderCase, variantSection } from "./gallery.ts";

const CASES = galleryCases().map((c) => {
  const html = renderCase(c);
  return { c, html, dom: parse(html) };
});

/** Unique findings, each `<case>: <what>`, sorted. */
const report = (lines: Iterable<string>) => [...new Set(lines)].sort();

/**
 * Every `data-slot` value and `ch-` class the specs declare, per markup version: markup 2 is v1's
 * parts with `markupParts[2]` replacing (or, `null`, dropping) them, so a v1-only class (Tabs'
 * `ch-tabs__radio`) in markup-2 HTML is undeclared there.
 */
const DECLARED = new Map(
  MARKUPS.map((m) => [m, { slots: new Set<string>(), classes: new Set<string>() }]),
);
for (const spec of SPECS as readonly PrimitiveSpec[])
  for (const m of MARKUPS) {
    const parts = m === 2 ? { ...spec.parts, ...spec.markupParts?.[2] } : spec.parts;
    const declared = DECLARED.get(m) as { slots: Set<string>; classes: Set<string> };
    for (const [name, part] of Object.entries(parts)) {
      if (!part) continue;
      declared.slots.add(slotName(spec, name));
      for (const cls of part.legacyClass?.split(" ") ?? []) declared.classes.add(cls);
    }
  }

/**
 * `ch-` classes in the HTML that no spec part declares, each with its reason. An entry ending in
 * `*` covers a prefix.
 */
const UNDECLARED_CLASSES: Readonly<Record<string, string>> = {
  "ch-surface": "the surface's own wrapper (html.ts), not a primitive's part",
  "ch-noscript": "the surface wrapper's no-JavaScript note for live fields (html.ts)",
  "ch-button--*": "a Button's variant modifier on the root, frozen v1 (BUTTON's root comment)",
  "ch-chart__*":
    "the chart's inside drawn by chartInner, whose bytes are the served chart.1.js (P1b's CHART_INNER)",
  "ch-motion-toggle":
    "the surface wrapper's pause-motion button (html.ts, WCAG 2.2.2), drawn for any surface that loops",
};

/**
 * Enum or boolean flips that leave the HTML unchanged, each with its reason. A default value is
 * the same as no value, so it is listed here rather than skipped silently.
 */
const DEAD_PROPS: Readonly<Record<string, string>> = {
  "Button.iconPosition=start": "the default",
  "Carousel.autoplay=off": "the default",
  "Carousel.controls=both": "the default",
  "Carousel.markers=numbers": "the default",
  "Chart.height=m": "the default",
  "Chart.stacked=true": "stacks series; the example has one series, so nothing moves",
  "CheckboxGroup.required=true":
    "at least one box: local mode draws nothing (the native attribute would ask for every box); stage B's Form checks it",
  "Dialog.dismiss=any": 'the default (`closedby="any"`)',
  "Form.purpose=feedback":
    "what the answers are for: it is sent with them (and picks stage C's notice); the form looks the same",
  "Form.purpose=quote":
    "what the answers are for: it is sent with them (and picks stage C's notice); the form looks the same",
  "Form.purpose=rsvp":
    "what the answers are for: it is sent with them (and picks stage C's notice); the form looks the same",
  "Progress.format=number": "the default",
  "TextField.kind=text": "the default",
  "Video.playback=controls": "the default",
};

const undeclaredClass = (m: MarkupVersion) => (cls: string) =>
  !DECLARED.get(m)?.classes.has(cls) &&
  !Object.keys(UNDECLARED_CLASSES).some((k) =>
    k.endsWith("*") ? cls.startsWith(k.slice(0, -1)) : k === cls,
  );

describe("Node tier: the checks themselves", () => {
  it("catch a broken fragment", () => {
    const dom = parse(
      '<div role="tabs" aria-controls="nope"><button></button><input id="a"><span id="a"></span><a href="#gone">x</a></div>',
    );
    const els = all(dom);
    expect(
      els
        .filter((el) => el.hasAttribute("role"))
        .map((el) => ARIA_ROLES.has(el.getAttribute("role") ?? "")),
    ).toEqual([false]);
    expect(
      els.flatMap((el) => idrefs(el)).filter(({ id }) => !dom.querySelector(`[id="${id}"]`)),
    ).toEqual([
      { attr: "aria-controls", id: "nope" },
      { attr: "href", id: "gone" },
    ]);
    expect(
      els.filter((el) => isInteractive(el) && !accessibleName(el, dom)).map((el) => el.tagName),
    ).toEqual(["BUTTON", "INPUT"]);
    expect(
      accessibleName(
        parse('<label>Name <input id="b"></label>').querySelector("input") as never,
        dom,
      ),
    ).toBe("Name");
  });
});

describe("Node tier: the generated gallery (RFC-0052 §8)", () => {
  it("covers every primitive, every flip, each markup version and locale", () => {
    expect(new Set(CASES.map(({ c }) => c.spec.name)).size).toBe(SPECS.length);
    // Each case draws its primitive, never a drop marker.
    const missing = CASES.filter(
      ({ c, dom }) => !dom.querySelector(`[data-slot="${c.spec.slot}"]`),
    ).map(({ c }) => c.label);
    expect(missing).toEqual([]);
  });

  it("uses valid ARIA roles only", () => {
    const bad = CASES.flatMap(({ c, dom }) =>
      all(dom)
        .filter((el) => el.hasAttribute("role"))
        .flatMap((el) =>
          (el.getAttribute("role") ?? "")
            .split(" ")
            .filter((r) => !ARIA_ROLES.has(r))
            .map((r) => `${c.label}: role "${r}" on <${el.tagName.toLowerCase()}>`),
        ),
    );
    expect(report(bad)).toEqual([]);
  });

  it("resolves every idref within the surface", () => {
    const bad = CASES.flatMap(({ c, dom }) =>
      all(dom).flatMap((el) =>
        idrefs(el)
          .filter(({ id }) => !dom.querySelector(`[id="${id}"]`))
          .map(({ attr, id }) => `${c.label}: ${attr}="${id}" on ${el.getAttribute("data-slot")}`),
      ),
    );
    expect(report(bad)).toEqual([]);
  });

  it("names every interactive element", () => {
    const bad = CASES.flatMap(({ c, dom }) =>
      all(dom)
        .filter((el) => isInteractive(el) && !accessibleName(el, dom))
        .map(
          (el) =>
            `${c.label}: unnamed <${el.tagName.toLowerCase()}> ${el.getAttribute("data-slot") ?? el.getAttribute("class") ?? ""}`,
        ),
    );
    expect(report(bad)).toEqual([]);
  });

  it("has no duplicate ids", () => {
    const bad = CASES.flatMap(({ c, dom }) => {
      const seen = new Set<string>();
      return all(dom).flatMap((el) => {
        const id = el.getAttribute("id");
        if (id === null) return [];
        if (seen.has(id)) return [`${c.label}: id "${id}" twice`];
        seen.add(id);
        return [];
      });
    });
    expect(report(bad)).toEqual([]);
  });

  it("writes only the slots and ch- classes the specs declare (or the reasoned allowlist)", () => {
    const bad = CASES.flatMap(({ c, dom }) =>
      all(dom).flatMap((el) => {
        const slot = el.getAttribute("data-slot");
        const classes = (el.getAttribute("class") ?? "")
          .split(" ")
          .filter((t) => t.startsWith("ch-"));
        return [
          ...(slot !== null && !DECLARED.get(c.markup)?.slots.has(slot) ? [`slot ${slot}`] : []),
          ...classes.filter(undeclaredClass(c.markup)).map((cls) => `class ${cls}`),
        ].map((what) => `${c.spec.name}: ${what}`);
      }),
    );
    expect(report(bad)).toEqual([]);
    // Every allowlisted class is still drawn somewhere.
    const drawn = CASES.flatMap(({ dom }) =>
      all(dom).flatMap((el) => (el.getAttribute("class") ?? "").split(" ")),
    );
    const stale = Object.keys(UNDECLARED_CLASSES).filter(
      (k) => !drawn.some((cls) => (k.endsWith("*") ? cls.startsWith(k.slice(0, -1)) : cls === k)),
    );
    expect(stale).toEqual([]);
  });

  it("has no dead props: each enum value and boolean flip changes the HTML", () => {
    // Compared with the example plus what the flip needs (`NEEDS`), so only the flip differs.
    const dead = CASES.filter(({ c }) => c.locale === "en" && c.variant.name !== "example")
      .filter(({ c, html }) => {
        const base = { ...c.variant, name: "base", props: c.variant.base };
        return html === renderCase({ ...c, section: variantSection(c.spec, base) });
      })
      .map(({ c }) => `${c.spec.name}.${c.variant.name} m${c.markup}`);
    const expected = Object.keys(DEAD_PROPS).flatMap((k) => MARKUPS.map((m) => `${k} m${m}`));
    expect(report(dead)).toEqual(expected.sort());
  });

  it("draws valid surfaces only", () => {
    const invalid = CASES.filter(({ c }) => c.locale === "en").flatMap(({ c }) =>
      surfaceProblems(c.section).map((p) => `${c.label}: ${p}`),
    );
    expect(invalid).toEqual([]);
  });
});
