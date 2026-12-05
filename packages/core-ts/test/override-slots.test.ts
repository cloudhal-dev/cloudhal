/**
 * RFC-0052 §5–§6: the slots an override must keep come from the runtime module's `binds`, only
 * where that module runs; the v1-only classes come from the specs (the golden file's `markup`).
 */
import { describe, expect, it } from "vitest";
import { legacyOnlyClasses, overrideSlots, primitiveSpec, SPECS } from "../src/surfaces.ts";

describe("overrideSlots", () => {
  it("is the tabs module's binds in markup 2, nothing in markup 1", () => {
    const tabs = primitiveSpec("Tabs");
    expect(tabs).toBeDefined();
    expect(overrideSlots(tabs as NonNullable<typeof tabs>, 2)).toEqual([
      "tabs",
      "tabs-list",
      "tabs-panel",
      "tabs-tab",
    ]);
    expect(overrideSlots(tabs as NonNullable<typeof tabs>, 1)).toEqual([]);
  });

  it("is empty for a primitive without a runtime or whose module binds no slot", () => {
    const binding = SPECS.filter((s) => s.name !== "Tabs").filter(
      (s) => overrideSlots(s, 1).length + overrideSlots(s, 2).length > 0,
    );
    expect(binding.map((s) => s.name)).toEqual([]);
    expect(primitiveSpec("testimonial")).toBeUndefined();
  });
});

describe("legacyOnlyClasses", () => {
  it("lists the Tabs classes markup 2 no longer writes", () => {
    expect(legacyOnlyClasses()).toEqual([
      "ch-tabs",
      "ch-tabs__panel",
      "ch-tabs__panels",
      "ch-tabs__radio",
      "ch-tabs__tab",
    ]);
  });
});
