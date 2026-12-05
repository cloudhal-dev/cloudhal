/**
 * RFC-0052 §4: the golden file's `markup` and `runtime` sections. Removing a part, changing a
 * slot, tag or role, removing or moving a legacy class, a state or a CSS variable, and removing a
 * module, a served name or a markup version are breaking for stable primitives; additions are
 * minor, and an experimental primitive may change in a minor.
 */
import { describe, expect, it } from "vitest";
import {
  type CatalogGolden,
  catalogGolden,
  compareGolden,
} from "../src/surfaces/catalog/compat.ts";
import { markupGolden, runtimeGolden } from "../src/surfaces/catalog/compat-markup.ts";
import { RUNTIME_MODULES } from "../src/surfaces/catalog/runtime-modules.ts";
import { definePrimitive } from "../src/surfaces/catalog/spec.ts";
import { SPECS } from "../src/surfaces/catalog/specs/index.ts";

const base = catalogGolden({ "rules.ts": "a".repeat(64) });

// biome-ignore lint/suspicious/noExplicitAny: JSON surgery on a deep copy
function changed(edit: (g: any) => void, from: CatalogGolden = base): CatalogGolden {
  const g = structuredClone(from);
  edit(g);
  return g;
}

const breaks = (old: CatalogGolden, next: CatalogGolden) => {
  const r = compareGolden(old, next);
  return { breaking: r.breaking, ok: r.ok };
};

describe("markupGolden", () => {
  it("pins every primitive's parts in markup 1, without attrs, slots from the spec", () => {
    const m = markupGolden();
    expect(m.versions).toEqual([1, 2]);
    expect(Object.keys(m["1"] as object)).toHaveLength(SPECS.length);
    expect((m["1"] as Record<string, unknown>).Tabs).toEqual({
      parts: {
        panels: { slot: "tabs-panels", tag: "div", legacyClass: "ch-tabs__panels" },
        radio: {
          slot: "tabs-radio",
          tag: "input",
          legacyClass: "ch-tabs__radio",
          native: ["checked"],
        },
        root: { slot: "tabs", tag: "div", legacyClass: "ch-tabs" },
        tab: { slot: "tabs-tab", tag: "label", legacyClass: "ch-tabs__tab" },
      },
    });
  });

  it("pins Tabs v2 (RFC-0052 §6): v1 parts replaced or dropped, no ch- class", () => {
    const m = markupGolden();
    expect(Object.keys(m["2"] as object)).toEqual(["TabPanel", "Tabs"]);
    const v2 = m["2"] as Record<string, unknown>;
    expect(v2.Tabs).toEqual({
      parts: {
        list: {
          slot: "tabs-list",
          tag: "div",
          role: "tablist",
          cssVars: ["--ch-active-tab-inline-size", "--ch-active-tab-inline-start"],
        },
        root: { slot: "tabs", tag: "div", orientation: true },
        tab: { slot: "tabs-tab", tag: "button", role: "tab", states: ["selected"] },
      },
    });
    expect(v2.TabPanel).toEqual({
      parts: {
        label: { slot: "tabs-panel-label", tag: "p" },
        root: { slot: "tabs-panel", tag: "div", role: "tabpanel", states: ["selected"] },
      },
    });
  });

  it("lists in markup 2 only the primitives whose markupParts[2] differ", () => {
    const plain = (name: string) => {
      const s = SPECS.find((x) => x.name === name) as (typeof SPECS)[number];
      const { markupParts: _, ...rest } = s;
      return definePrimitive(rest);
    };
    const v1 = SPECS.map((s) => (s.markupParts ? plain(s.name) : s));
    expect(markupGolden(v1).versions).toEqual([1]);
    expect(markupGolden(v1)["2"]).toBeUndefined();
    const m = markupGolden(SPECS.map((s) => (s.name === "TabPanel" ? plain("TabPanel") : s)));
    expect(Object.keys(m["2"] as object)).toEqual(["Tabs"]);
  });

  it("pins every served module name from runtime-modules.ts", () => {
    expect(base.runtime).toEqual(runtimeGolden(RUNTIME_MODULES));
    expect(base.runtime?.surface?.aliases).toContain("/_cloudhal/surface.1.js");
  });
});

describe("compareGolden: markup", () => {
  it("fails on a removed part, a changed tag, slot or role", () => {
    const next = changed((g) => {
      const tabs = g.markup["1"].Tabs.parts;
      delete tabs.panels;
      tabs.tab.tag = "button";
      tabs.radio.slot = "tabs-input";
      g.markup["1"].Tooltip.parts.root.role = "status";
    });
    expect(breaks(base, next)).toEqual({
      ok: false,
      breaking: [
        "markup 1 Tabs.panels: part removed",
        "markup 1 Tabs.radio: slot changed from tabs-radio to tabs-input",
        "markup 1 Tabs.tab: tag changed from label to button",
        "markup 1 Tooltip.root: role changed from tooltip to status",
      ],
    });
  });

  it("fails on a removed or moved legacy class, native state, state or CSS variable", () => {
    const old = changed((g) => {
      g.markup["1"].Carousel.parts.track.states = ["pending"];
      g.markup["1"].Carousel.parts.track.cssVars = ["--ch-slide"];
    });
    const next = changed((g) => {
      const c = g.markup["1"].Carousel.parts;
      delete c.arrow.legacyClass;
      c.track.legacyClass = "ch-carousel__slide";
      c.slide.legacyClass = "ch-carousel__track";
      g.markup["1"].Disclosure.parts.root.native = [];
      g.markup["1"].Button.parts.icon.legacyClass = "ch-icon";
    });
    expect(breaks(old, next).breaking).toEqual([
      "markup 1 Button.icon: legacy class ch-button__icon removed",
      "markup 1 Carousel.track: states pending removed",
      "markup 1 Carousel.track: cssVars --ch-slide removed",
      "markup 1 Carousel.arrow: legacy class ch-carousel__arrow removed",
      "markup 1 Carousel.slide: legacy class ch-carousel__slide moved to part track",
      "markup 1 Carousel.track: legacy class ch-carousel__track moved to part slide",
      "markup 1 Disclosure.root: native open removed",
    ]);
  });

  it("fails on a removed markup version, and on a v2 part removed or changed", () => {
    const v1Only = changed((g) => {
      g.markup.versions = [1];
      delete g.markup["2"];
    });
    expect(breaks(base, v1Only).breaking).toEqual(["markup 2: version removed"]);
    const next = changed((g) => {
      delete g.markup["2"].Tabs.parts.list;
      g.markup["2"].TabPanel.parts.root.role = "region";
    });
    expect(breaks(base, next).breaking).toEqual([
      "markup 2 TabPanel.root: role changed from tabpanel to region",
      "markup 2 Tabs.list: part removed",
    ]);
  });

  it("passes additions: a new part, state, CSS variable or markup version", () => {
    const next = changed((g) => {
      const tabs = g.markup["1"].Tabs.parts;
      tabs.list = { slot: "tabs-list", tag: "div", role: "tablist" };
      tabs.root.states = ["pending"];
      tabs.root.cssVars = ["--ch-active-tab-inline-size"];
      g.markup.versions = [1, 2, 3];
      g.markup["3"] = { Tabs: { parts: { root: { slot: "tabs", tag: "div" } } } };
    });
    expect(breaks(base, next)).toEqual({ ok: true, breaking: [] });
  });

  it("lets an experimental primitive's markup change in a minor", () => {
    const old = changed((g) => {
      g.primitives.Tabs.stability = "experimental";
    });
    const next = changed((g) => {
      delete g.markup["1"].Tabs.parts.radio;
      g.markup["1"].Tabs.parts.tab.tag = "button";
    });
    expect(breaks(old, next)).toEqual({ ok: true, breaking: [] });
  });

  it("lets a break pass with a major bump", () => {
    const next = changed((g) => {
      g.catalogVersion = "2.0";
      delete g.markup["1"].Tabs.parts.radio;
    });
    const r = compareGolden(base, next);
    expect(r).toMatchObject({ ok: true, majorBumped: true });
    expect(r.breaking).toEqual(["markup 1 Tabs.radio: part removed"]);
  });

  it("passes a golden file from before RFC-0052 P2 (no markup or runtime yet)", () => {
    const old = changed((g) => {
      delete g.markup;
      delete g.runtime;
    });
    expect(breaks(old, base)).toEqual({ ok: true, breaking: [] });
  });
});

describe("compareGolden: runtime", () => {
  it("fails on a removed module, a removed alias or current name, and a dropped bound slot", () => {
    const old = changed((g) => {
      g.runtime.tabs = { path: "/_cloudhal/tabs.1.js", aliases: [], binds: ["tabs", "tabs-tab"] };
    });
    expect(base.runtime?.tabs).toEqual({
      path: "/_cloudhal/tabs.1.js",
      aliases: [],
      binds: ["tabs", "tabs-list", "tabs-panel", "tabs-tab"],
    });
    const next = changed((g) => {
      delete g.runtime.prefs;
      g.runtime.carousel.aliases = ["/_cloudhal/carousel.2.js", "/_cloudhal/carousel.3.js"];
      g.runtime.overlay.path = "/_cloudhal/overlay.3.js";
      g.runtime.tabs = { path: "/_cloudhal/tabs.1.js", aliases: [], binds: ["tabs"] };
    });
    expect(breaks(old, next).breaking).toEqual([
      "runtime carousel: served path(s) /_cloudhal/carousel.1.js removed",
      "runtime overlay: served path(s) /_cloudhal/overlay.2.js removed",
      "runtime prefs: module removed (old pages still load /_cloudhal/prefs.1.js)",
      "runtime tabs: no longer binds tabs-tab",
    ]);
  });

  it("passes a new module, a new name with the old one kept as an alias, and a new bound slot", () => {
    const next = changed((g) => {
      g.runtime.tabs.binds.push("tabs-panel-label");
      g.runtime.lists = { path: "/_cloudhal/lists.1.js", aliases: [], binds: ["lists"] };
      g.runtime.overlay = {
        path: "/_cloudhal/overlay.3.js",
        aliases: ["/_cloudhal/overlay.1.js", "/_cloudhal/overlay.2.js"],
        binds: ["dialog"],
      };
    });
    expect(breaks(base, next)).toEqual({ ok: true, breaking: [] });
  });
});
