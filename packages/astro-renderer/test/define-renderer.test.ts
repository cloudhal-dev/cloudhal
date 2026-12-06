// RFC-0052 §2–§3, P1b: every primitive's renderer is bound to its spec; parts carry `data-slot`.
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { type PrimitiveSpec, SPECS } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import {
  attrsHtml,
  defineRenderer,
  type RenderContext,
  slotAttrs,
  slotName,
  specOf,
} from "../src/surfaces/define.ts";
import { PRIMITIVE_HTML } from "../src/surfaces/primitives/index.ts";
import { renderSurface } from "../src/surfaces.ts";
import { GALLERY_MEDIA, galleryHtml } from "./gallery/primitive-gallery.ts";

/** Chart parts drawn by `chartInner`, whose bytes are the served `chart.1.js` (slotted in P2). */
const CHART_INNER = new Set(["legend", "swatch", "svg", "grid", "tick", "total", "empty", "data"]);
/** Parts only a runtime module draws: a sortable Table's header button (the table module). */
const MODULE_PARTS = new Set(["table-sort"]);
/** Parts drawn only in a preview of a site whose forms are off (form-primitive.test.ts draws it). */
const PREVIEW_PARTS = new Set(["form-off"]);
/** Roots whose tag the props choose (`level`, `ordered`, `href`, an action). */
const OTHER_TAGS: Readonly<Record<string, readonly string[]>> = {
  heading: ["h1", "h3", "h4"],
  list: ["ol"],
  card: ["a"],
  button: ["button"],
  // RFC-0055 §4: a Timeline's titles are headings with `level`
  "timeline-title": ["h2", "h3", "h4"],
};
const VOID = new Set([
  "area",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
]);

/** Where each `data-slot` value comes from. */
const BY_SLOT = new Map<string, { spec: PrimitiveSpec; part: string }>();
for (const spec of SPECS)
  for (const part of Object.keys(spec.parts)) BY_SLOT.set(slotName(spec, part), { spec, part });

interface El {
  tag: string;
  attrs: Record<string, string>;
  /** The nearest slotted element's spec, this one included. */
  owner: PrimitiveSpec | undefined;
}

/** The gallery's elements in order, each with its owning primitive (a test-only tag scanner). */
function elements(html: string): El[] {
  const out: El[] = [];
  const stack: (PrimitiveSpec | undefined)[] = [];
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"]|"[^"]*")*)>/g)) {
    const [, close, rawTag, body = ""] = m;
    const tag = (rawTag as string).toLowerCase();
    if (close) {
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of body.matchAll(/([a-zA-Z:-]+)(?:="([^"]*)")?/g))
      attrs[a[1] as string] = a[2] ?? "";
    const slot = attrs["data-slot"];
    const owner = slot !== undefined ? BY_SLOT.get(slot)?.spec : stack.at(-1);
    out.push({ tag, attrs, owner });
    if (!VOID.has(tag) && !body.trimEnd().endsWith("/")) stack.push(owner);
  }
  return out;
}

const tokens = (c: string | undefined) => new Set((c ?? "").split(" ").filter(Boolean));

/** The part of `spec` whose frozen class the element carries (the most specific one). */
function partByClass(spec: PrimitiveSpec, cls: Set<string>): string | undefined {
  let best: [string, number] | undefined;
  for (const [name, p] of Object.entries(spec.parts)) {
    const need = tokens(p.legacyClass);
    if (need.size === 0 || ![...need].every((t) => cls.has(t))) continue;
    if (!best || need.size > best[1]) best = [name, need.size];
  }
  return best?.[0];
}

// Parts the gallery's surfaces leave out: a heading split into characters.
const extra = renderSurface({
  id: "sec_gallery009",
  kind: "surface",
  catalog: "blog@1",
  components: [
    {
      id: "root",
      component: "Heading",
      props: { text: "Chars" },
      motion: { reveal: "split-chars" },
    },
  ],
} as SurfaceSection);
const html = galleryHtml() + extra;
const all = elements(html);

describe("defineRenderer (RFC-0052 §2)", () => {
  it("binds one renderer to each spec, and only to specs", () => {
    expect(Object.keys(PRIMITIVE_HTML).sort()).toEqual(SPECS.map((s) => s.name).sort());
    expect(new Set(BY_SLOT.keys()).size).toBe(
      SPECS.reduce((n, s) => n + Object.keys(s.parts).length, 0),
    );
  });

  it("puts data-slot on every element carrying a part's frozen class", () => {
    const missing: string[] = [];
    for (const el of all) {
      if (!el.owner) continue;
      const part = partByClass(el.owner, tokens(el.attrs.class));
      if (!part || (el.owner.name === "Chart" && CHART_INNER.has(part))) continue;
      if (el.attrs["data-slot"] !== slotName(el.owner, part))
        missing.push(`${el.owner.name}.${part}: <${el.tag} class="${el.attrs.class}">`);
    }
    expect(missing).toEqual([]);
  });

  it("writes each slotted element with its part's tag, frozen class and role", () => {
    const wrong: string[] = [];
    for (const el of all) {
      const slot = el.attrs["data-slot"];
      if (slot === undefined) continue;
      const at = BY_SLOT.get(slot);
      if (!at) {
        wrong.push(`unknown slot ${slot}`);
        continue;
      }
      const p = at.spec.parts[at.part];
      if (!p) continue;
      const cls = tokens(el.attrs.class);
      if (el.tag !== p.tag && !OTHER_TAGS[slot]?.includes(el.tag))
        wrong.push(`${slot}: tag ${el.tag}, spec ${p.tag}`);
      if (![...tokens(p.legacyClass)].every((t) => cls.has(t)))
        wrong.push(`${slot}: class "${el.attrs.class ?? ""}", spec ${p.legacyClass}`);
      if (p.role && el.attrs.role !== p.role) wrong.push(`${slot}: role ${el.attrs.role}`);
    }
    expect(wrong).toEqual([]);
  });

  it("draws every part the specs declare, except the chart's inside, module and preview-only parts", () => {
    const seen = new Set(all.map((el) => el.attrs["data-slot"]));
    const unseen = [...BY_SLOT].filter(
      ([slot, at]) =>
        !seen.has(slot) &&
        !MODULE_PARTS.has(slot) &&
        !PREVIEW_PARTS.has(slot) &&
        !(at.spec.name === "Chart" && CHART_INNER.has(at.part)),
    );
    expect(unseen.map(([slot]) => slot)).toEqual([]);
  });

  it("is pure: the same props draw the same bytes", () => {
    expect(galleryHtml()).toBe(galleryHtml());
    expect(galleryHtml({ ...GALLERY_MEDIA, markup: 1 })).toBe(galleryHtml());
  });

  it("writes no data-state but the carousel's frozen rotate hook (RFC-0052 §3.3)", () => {
    const stated = all.filter((el) => "data-state" in el.attrs);
    expect(stated.length).toBeGreaterThan(0);
    expect(stated.map((el) => el.attrs["data-slot"])).toEqual(stated.map(() => "carousel-rotate"));
  });
});

describe("ctx.part and slotAttrs", () => {
  const ids = { root: "x", child: (i: number) => `x-${i}`, part: (n: string) => `x-${n}` };

  it("ctx.part is slotAttrs serialized, for every part of every spec", () => {
    for (const spec of SPECS) {
      const names = Object.keys(spec.parts);
      const drawn = defineRenderer(spec, (_n, ctx) => names.map((p) => ctx.part(p)).join("|"))(
        { id: "a", component: spec.name, props: {}, children: [] },
        { id: "x", scope: "s" },
      );
      const expected = names.map((p) => attrsHtml(slotAttrs(spec, p, { state: undefined, ids })));
      expect(drawn).toBe(expected.join("|"));
    }
  });

  it("writes the class, then the slot, the role, presence states and the extra", () => {
    const tooltip = specOf("Tooltip");
    expect(slotAttrs(tooltip, "root", { state: undefined, ids })).toEqual({
      class: "ch-tooltip",
      "data-slot": "tooltip",
      role: "tooltip",
    });
    const spec = {
      ...specOf("Tabs"),
      state: (props: Readonly<Record<string, unknown>>) => ({ on: props.on === true }),
      parts: {
        root: { tag: "div" },
        tab: {
          tag: "button",
          role: "tab",
          states: ["selected"],
          attrs: (s: { on: boolean }, i: { part(n: string, k?: number): string }, n?: number) =>
            s.on ? { "data-selected": "", "aria-controls": i.part("panel", n) } : {},
        },
      },
      markupParts: { 2: { root: { tag: "section" }, gone: null } },
    } as unknown as PrimitiveSpec<{ on: boolean }>;
    const render = defineRenderer(spec, (_n, ctx: RenderContext<{ on: boolean }>) =>
      [ctx.part("root"), ctx.part("tab", ' id="t"', 2), String(ctx.markup)].join("|"),
    );
    const node = { id: "a", component: "Tabs", props: { on: true }, children: [] };
    expect(render(node, { id: "x", scope: "s" })).toBe(
      ' data-slot="tabs"| data-slot="tabs-tab" role="tab" data-selected aria-controls="x-panel-2" id="t"|1',
    );
    expect(render(node, { id: "x", scope: "s", media: { markup: 2 } })).toBe(
      ' data-slot="tabs"| data-slot="tabs-tab" role="tab" data-selected aria-controls="x-panel-2" id="t"|2',
    );
    expect(() =>
      defineRenderer(spec, (_n, ctx) => ctx.part("gone"))(node, {
        id: "x",
        scope: "s",
        media: { markup: 2 },
      }),
    ).toThrow(/no part gone in markup 2/);
    expect(() =>
      defineRenderer(spec, (_n, ctx) => ctx.slot("nope"))(node, { id: "x", scope: "s" }),
    ).toThrow(/no part nope/);
  });

  it("passes the position and prints the kit's words escaped", () => {
    const render = defineRenderer(
      specOf("Carousel"),
      (_n, ctx) =>
        `${ctx.position.index}/${ctx.position.count} ${ctx.t("carouselSlideOf", { n: "<1>", total: "2" })}`,
    );
    const node = { id: "a", component: "Carousel", props: {}, children: [] };
    expect(render(node, { id: "x", scope: "s" })).toBe("0/1 &lt;1&gt; of 2");
    expect(render(node, { id: "x", scope: "s", position: { index: 2, count: 3 } })).toMatch(
      /^2\/3 /,
    );
  });
});
