// @vitest-environment happy-dom
/**
 * RFC-0052 §6: the `tabs` module (`runtime-src/tabs.ts`, served as `/_cloudhal/tabs.1.js`), run in
 * a DOM over the server's markup-2 Tabs: it binds and drops `data-ch-pending`, keeps one tab stop,
 * moves and selects with the arrows (Left and Right swapped right to left), Home and End, and
 * clicks, selects the tab of a panel that `beforematch` reveals, and places the indicator through
 * `--ch-active-tab-*`. happy-dom has no layout and no `:dir()`, so both are stubbed.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { renderSurface } from "../src/surfaces.ts";

/** The bits of the happy-dom globals these tests use (the package's types have no DOM lib). */
interface El {
  id: string;
  tabIndex: number;
  style: { getPropertyValue(name: string): string };
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  matches(selector: string): boolean;
  closest(selector: string): El | null;
  focus(): void;
  click(): void;
  dispatchEvent(event: unknown): boolean;
  getBoundingClientRect(): { left: number; right: number; width: number };
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    activeElement: unknown;
    querySelectorAll(s: string): El[];
    getElementById(id: string): El | null;
  };
  Element: { prototype: Record<string, unknown> };
  Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
  KeyboardEvent: new (
    type: string,
    init?: { key?: string; bubbles?: boolean; altKey?: boolean },
  ) => unknown;
};
const document = dom.document;
const all = (s: string): El[] => Array.from(document.querySelectorAll(s));
/** The server's HTML without its module tag (the test runs the module itself; happy-dom loads no files). */
const withoutScript = (html: string) => html.slice(0, html.indexOf("<script"));
const proto = dom.Element.prototype;
const saved = { matches: proto.matches, rect: proto.getBoundingClientRect };

afterEach(() => {
  proto.matches = saved.matches;
  proto.getBoundingClientRect = saved.rect;
  document.body.innerHTML = "";
});

const panel = (id: string, label: string) => [
  { id, component: "TabPanel", props: { label }, children: [`${id}-t`] },
  { id: `${id}-t`, component: "Text", props: { text: `${label} price` } },
];

/** Plans with three panels in markup 2, inside `<div dir>`, the module run over it. */
function mount(dir: "ltr" | "rtl" = "ltr") {
  const section = {
    id: "sec_tabs01",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Tabs", props: { label: "Plans" }, children: ["m", "y", "l"] },
      ...panel("m", "Monthly"),
      ...panel("y", "Yearly"),
      ...panel("l", "Lifetime"),
    ],
  } as unknown as SurfaceSection;
  const html = renderSurface(section, { media: { markup: 2 } as never });
  document.body.innerHTML = `<div dir="${dir}">${withoutScript(html)}</div>`;
  // happy-dom knows no `:dir()`: answer it from the `dir` attribute.
  proto.matches = function (this: El, s: string) {
    if (s === ":dir(rtl)") return this.closest("[dir]")?.getAttribute("dir") === "rtl";
    return (saved.matches as (s: string) => boolean).call(this, s);
  };
  // No layout: each tab is 100 px wide, side by side from the list's start edge, in a 300 px list.
  proto.getBoundingClientRect = function (this: El) {
    const tabs = all('[data-slot="tabs-tab"]');
    const i = tabs.indexOf(this);
    const rtl = this.matches(":dir(rtl)");
    const left = i < 0 ? 0 : rtl ? 200 - i * 100 : i * 100;
    return { left, right: i < 0 ? 300 : left + 100, width: i < 0 ? 300 : 100 };
  };
  new Function(clientModule("tabs").code)();
  const tabs = all('[data-slot="tabs-tab"]');
  const list = all('[data-slot="tabs-list"]')[0] as El;
  return { tabs, list };
}

const selected = (tabs: El[]) =>
  tabs.map(
    (t) => `${t.getAttribute("aria-selected")}/${t.tabIndex}/${t.hasAttribute("data-selected")}`,
  );
const press = (at: El, key: string, altKey = false) => {
  at.focus();
  at.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, altKey }));
};
const panelOf = (t: El) => document.getElementById(t.getAttribute("aria-controls") ?? "") as El;

describe("the tabs module (RFC-0052 §6)", () => {
  it("binds: drops data-ch-pending and places the indicator under the selected tab", () => {
    const { list } = mount();
    expect(list.hasAttribute("data-ch-pending")).toBe(false);
    expect(list.getAttribute("aria-label")).toBe("Plans");
    expect(list.style.getPropertyValue("--ch-active-tab-inline-start")).toBe("0px");
    expect(list.style.getPropertyValue("--ch-active-tab-inline-size")).toBe("100px");
  });

  it("moves and selects with the arrows, wrapping, and with Home and End: one tab stop", () => {
    const { tabs, list } = mount();
    const [m, y, l] = tabs as [El, El, El];
    press(m, "ArrowRight");
    expect(document.activeElement).toBe(y);
    expect(selected(tabs)).toEqual(["false/-1/false", "true/0/true", "false/-1/false"]);
    expect(panelOf(y).hasAttribute("hidden")).toBe(false);
    expect(panelOf(y).hasAttribute("data-selected")).toBe(true);
    expect(panelOf(m).getAttribute("hidden")).toBe("until-found");
    expect(list.style.getPropertyValue("--ch-active-tab-inline-start")).toBe("100px");
    press(y, "ArrowRight");
    press(l, "ArrowRight");
    expect(document.activeElement).toBe(m);
    press(m, "ArrowLeft");
    expect(document.activeElement).toBe(l);
    press(l, "Home");
    expect(document.activeElement).toBe(m);
    press(m, "End");
    expect(document.activeElement).toBe(l);
    expect(selected(tabs)).toEqual(["false/-1/false", "false/-1/false", "true/0/true"]);
    expect(tabs.filter((t) => t.tabIndex === 0)).toEqual([l]);
  });

  it("swaps Left and Right right to left, and measures from the inline start", () => {
    const { tabs, list } = mount("rtl");
    const [m, y] = tabs as [El, El, El];
    press(m, "ArrowLeft");
    expect(document.activeElement).toBe(y);
    expect(list.style.getPropertyValue("--ch-active-tab-inline-start")).toBe("100px");
    press(y, "ArrowRight");
    expect(document.activeElement).toBe(m);
    expect(list.style.getPropertyValue("--ch-active-tab-inline-start")).toBe("0px");
  });

  it("ignores other keys and modified arrows (Alt+Left is the browser's back)", () => {
    const { tabs } = mount();
    const [m] = tabs as [El, El, El];
    press(m, "ArrowRight", true);
    press(m, "a");
    press(m, "ArrowDown");
    expect(selected(tabs)).toEqual(["true/0/true", "false/-1/false", "false/-1/false"]);
  });

  it("selects a clicked tab, and the tab of a panel that beforematch reveals", () => {
    const { tabs } = mount();
    const [, y, l] = tabs as [El, El, El];
    l.click();
    expect(selected(tabs)).toEqual(["false/-1/false", "false/-1/false", "true/0/true"]);
    panelOf(y).dispatchEvent(new dom.Event("beforematch", { bubbles: true }));
    expect(selected(tabs)).toEqual(["false/-1/false", "true/0/true", "false/-1/false"]);
    expect(panelOf(y).hasAttribute("hidden")).toBe(false);
  });

  it("drives each list's own tabs only, never those of Tabs nested in a panel", () => {
    const inner = [
      { id: "in", component: "Tabs", children: ["a", "b"] },
      ...panel("a", "Alpha"),
      ...panel("b", "Beta"),
    ];
    const nested = {
      id: "sec_tabs02",
      kind: "surface",
      catalog: "blog@1",
      components: [
        { id: "root", component: "Tabs", children: ["o1", "o2"] },
        { id: "o1", component: "TabPanel", props: { label: "Outer 1" }, children: ["in"] },
        ...panel("o2", "Outer 2"),
        ...inner,
      ],
    } as unknown as SurfaceSection;
    document.body.innerHTML = withoutScript(
      renderSurface(nested, { media: { markup: 2 } as never }),
    );
    new Function(clientModule("tabs").code)();
    const tabs = all('[data-slot="tabs-tab"]');
    // The outer list comes first, then its panels: the inner list sits in the first one.
    const [o1, o2, a, b] = tabs as [El, El, El, El];
    expect(tabs.map((t) => t.id.slice("ch-sec_tabs02-".length))).toEqual([
      "o1-tab",
      "o2-tab",
      "a-tab",
      "b-tab",
    ]);
    press(o1, "ArrowRight");
    expect(document.activeElement).toBe(o2);
    press(a, "ArrowRight");
    expect(document.activeElement).toBe(b);
    expect(selected([o1, o2])).toEqual(["false/-1/false", "true/0/true"]);
  });
});
