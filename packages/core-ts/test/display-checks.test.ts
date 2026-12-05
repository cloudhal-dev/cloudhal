/**
 * RFC-0055 §4–§7: the display primitives' range rules (`checks/display.ts`) and number repairs
 * (`repair-ranges.ts`): values are clamped and Rating rounds to a half; ranges that can't be read
 * are refused, never guessed.
 */
import { describe, expect, it } from "vitest";
import { checkSurface, createCatalog, repairComponent } from "../src/surfaces.ts";

const catalog = createCatalog({ name: "blog", major: 1 });
const issues = (component: string, props: Record<string, unknown>, data?: object) =>
  checkSurface(
    {
      id: "sec_a",
      kind: "surface",
      catalog: "blog@1",
      components: [{ id: "root", component, props }],
      ...(data ? { data } : {}),
    } as never,
    catalog,
  ).issues.map((i) => `${i.path} ${i.message}`);
const repaired = (component: string, props: Record<string, unknown>) => {
  const r = repairComponent({ id: "x", component, props } as never, catalog);
  return { props: r.component.props, notes: r.notes };
};

describe("display checks (RFC-0055 §5–§6)", () => {
  it("accepts the examples' kind of values, and bound values", () => {
    expect(issues("Progress", { label: "Goal", value: 40, max: 50 })).toEqual([]);
    expect(
      issues("Progress", { label: "Goal", value: { path: "/raised" } }, { raised: 3 }),
    ).toEqual([]);
    expect(
      issues("Meter", {
        label: "Battery",
        value: 72,
        min: 0,
        max: 100,
        low: 20,
        high: 80,
        optimum: 90,
      }),
    ).toEqual([]);
    expect(issues("Rating", { value: 4.5, max: 5, count: 12 })).toEqual([]);
    expect(issues("Avatar", { name: "Ada", asset: "asset:ast_example01" })).toEqual([]);
    expect(
      issues("Timeline", { items: [{ date: "2024-05", title: "A", tone: "brand", icon: "star" }] }),
    ).toEqual([]);
  });

  it("refuses ranges that can't be read", () => {
    expect(issues("Progress", { label: "Goal", value: 1, max: 0 })).toEqual([
      "/components/0/props/max above 0",
    ]);
    expect(issues("Meter", { label: "M", value: 1, min: 5, max: 5 })).toEqual([
      "/components/0/props/max above min (5)",
    ]);
    expect(
      issues("Meter", { label: "M", value: 1, max: 10, low: 8, high: 2, optimum: 11 }),
    ).toEqual([
      "/components/0/props/optimum between min (0) and max (10)",
      "/components/0/props/high at least low (8)",
    ]);
    expect(issues("Rating", { value: 4, max: 3 })).toEqual([
      "/components/0/props/value at most max (3)",
    ]);
    expect(issues("Timeline", { items: [{ date: "May 2024", title: "A" }] })[0]).toMatch(
      /^\/components\/0\/props\/items\/0\/date /,
    );
    expect(issues("Timeline", { items: [] })).toEqual([
      "/components/0/props/items at least 1 item",
    ]);
  });
});

describe("display repairs", () => {
  it("clamp values into range and round ratings to a half", () => {
    expect(repaired("Progress", { label: "G", value: 120 })).toEqual({
      props: { label: "G", value: 100 },
      notes: ["x: value 120 → 100"],
    });
    expect(repaired("Meter", { label: "M", value: -3, min: 0, max: 10 }).props).toMatchObject({
      value: 0,
    });
    expect(repaired("Rating", { value: 4.3 }).props).toEqual({ value: 4.5 });
    expect(repaired("Rating", { value: 7, max: 5 }).props).toEqual({ value: 5, max: 5 });
  });

  it("leave bound values and unreadable ranges to the check", () => {
    expect(repaired("Progress", { label: "G", value: { path: "/v" } }).notes).toEqual([]);
    expect(repaired("Meter", { label: "M", value: 50, min: 10, max: 5 }).notes).toEqual([]);
    expect(repaired("Progress", { label: "G", value: 3, max: 0 }).notes).toEqual([]);
  });
});
