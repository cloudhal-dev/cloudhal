/** RFC-0055 §10 (catalog 1.2): a Table's `sort` and `sortable` props, and `sort.field`'s rule. */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { createCatalog } from "../src/surfaces/catalog/index.ts";
import { checkSurface } from "../src/surfaces/checks/index.ts";

const table = (props: Record<string, unknown>): SurfaceSection =>
  ({
    id: "sec_table",
    kind: "surface",
    catalog: "blog@1",
    components: [
      {
        id: "root",
        component: "Table",
        props: {
          caption: "Plans",
          rows: { path: "/plans" },
          columns: [
            { field: "name", label: "Plan", sortable: true },
            { field: "price", label: "Price", format: "currency", currency: "USD" },
          ],
          ...props,
        },
      },
    ],
    data: { plans: [] },
  }) as unknown as SurfaceSection;
const issues = (props: Record<string, unknown>) =>
  checkSurface(table(props), createCatalog()).issues.map((i) => `${i.path} ${i.message}`);

describe("Table sort (RFC-0055 §10)", () => {
  it("takes sortable columns and a sort that names a column", () => {
    expect(issues({})).toEqual([]);
    expect(issues({ sort: { field: "price", order: "descending" } })).toEqual([]);
  });

  it("refuses a sort naming no column, an unknown order or a missing part", () => {
    expect(issues({ sort: { field: "cost", order: "ascending" } })).toEqual([
      "/components/0/props/sort/field sort.field must name a column (name, price)",
    ]);
    expect(issues({ sort: { field: "price", order: "up" } }).length).toBe(1);
    expect(issues({ sort: { field: "price" } }).length).toBe(1);
  });

  it("leaves a sort alone when the columns are bound (P5g-b: known only when drawn)", () => {
    const columns = {
      call: "choose",
      args: { value: { path: "/billing" }, cases: { monthly: { path: "/monthly" } } },
    };
    expect(issues({ columns, sort: { field: "price", order: "ascending" } })).toEqual([]);
  });
});
