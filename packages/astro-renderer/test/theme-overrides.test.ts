/**
 * RFC-0052 §5: what `SurfaceNode.astro` gives a theme's own component for a primitive
 * (`blocks: { Tabs: MyTabs }`): `slots(part, n?)`, the same attributes Cloudhal's markup writes,
 * and `t(key)`, the kit's words; and the preview-only marker before an override whose runtime
 * module binds by slot. The site's HTML carries no marker.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { en } from "../src/kit-strings/en.ts";
import { kitStrings } from "../src/kit-words.ts";
import type { MediaContext } from "../src/media.ts";
import { attrsHtml } from "../src/surfaces/define.ts";
import { overrideHelpers, overrideMarker } from "../src/surfaces/override.ts";
import { renderSurface, surfaceScope, surfaceTree } from "../src/surfaces.ts";

const section = (components: Record<string, unknown>[]): SurfaceSection => ({
  id: "sec_over1",
  kind: "surface",
  catalog: "blog@1",
  components: components as unknown as SurfaceComponent[] as SurfaceSection["components"],
});
const TABS = section([
  { id: "root", component: "Tabs", props: { label: "Plans" }, children: ["a", "b"] },
  { id: "a", component: "TabPanel", props: { label: "Monthly" } },
  { id: "b", component: "TabPanel", props: { label: "Yearly" } },
]);
const scope = surfaceScope(TABS);
const tabsNode = (media: MediaContext) => {
  const root = surfaceTree(TABS, { media }).root;
  if (!root) throw new Error("no root");
  return root;
};

describe("override props", () => {
  it("slots(part, n) are the attributes Cloudhal's own Tabs write, in the page's markup", () => {
    const media: MediaContext = { markup: 2 };
    const { slots } = overrideHelpers(tabsNode(media), scope, media, undefined);
    expect(slots?.("list")).toEqual({
      "data-slot": "tabs-list",
      role: "tablist",
      "aria-label": "Plans",
    });
    // The tab points at its panel, the Tabs' second child, with the ids the tabs module binds by.
    expect(slots?.("tab", 1)).toEqual({
      "data-slot": "tabs-tab",
      role: "tab",
      type: "button",
      "aria-selected": "false",
      tabindex: "-1",
      id: `${scope}-b-tab`,
      "aria-controls": `${scope}-b`,
    });
    const html = renderSurface(TABS, { media });
    for (const [part, n] of [["root"], ["list"], ["tab", 0], ["tab", 1]] as const)
      expect(html).toContain(attrsHtml(slots?.(part, n) ?? {}));
    // Markup 1's parts, with their frozen classes; a part markup 2 dropped is refused.
    const v1 = overrideHelpers(tabsNode({}), scope, {}, undefined);
    expect(v1.slots?.("radio")).toEqual({ class: "ch-tabs__radio", "data-slot": "tabs-radio" });
    expect(() => slots?.("radio")).toThrow(/no part radio in markup 2/);
  });

  it("t(key, params) prints the kit's words in the page's language, unescaped", () => {
    const node = tabsNode({});
    expect(overrideHelpers(node, scope, undefined, undefined).t("sending")).toBe(en.sending);
    expect(overrideHelpers(node, scope, { locale: "tr" }, undefined).t("sending")).toBe(
      kitStrings("tr").sending,
    );
    expect(kitStrings("tr").sending).not.toBe(en.sending);
  });

  it("a theme block type gets t but no slots", () => {
    const node = { ...tabsNode({}), entry: { kind: "block" } } as never;
    const helpers = overrideHelpers(node, scope, undefined, undefined);
    expect(helpers.slots).toBeUndefined();
    expect(typeof helpers.t).toBe("function");
  });
});

describe("the preview marker", () => {
  it("names the slots the tabs module binds by, in previews of markup 2 only", () => {
    const media: MediaContext = { markup: 2, preview: true };
    expect(overrideMarker(tabsNode(media), scope, media, true)).toBe(
      `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="${scope}-root" data-component="Tabs"></template>`,
    );
    // The site's HTML is unchanged; markup 1 loads no module to bind.
    expect(overrideMarker(tabsNode({ markup: 2 }), scope, { markup: 2 }, false)).toBe("");
    expect(overrideMarker(tabsNode({ preview: true }), scope, { preview: true }, true)).toBe("");
  });

  it("is never written for a primitive without a slot-binding runtime", () => {
    const card = surfaceTree(section([{ id: "root", component: "Card", children: [] }])).root;
    expect(card && overrideMarker(card, scope, { markup: 2, preview: true }, true)).toBe("");
  });
});
