// @vitest-environment happy-dom
/**
 * RFC-0055 P5g-b, §10 "Live redraw": in a live surface a Table with bound `rows` carries its raw
 * props (`data-ch-table`), and surface.12 imports the table module (`table.2.js`) and has it draw
 * the rows again whenever the data changes: a monthly/yearly Toggle read through `choose` updates
 * the prices, in the reader's current order. The module draws the rows with `table-cells.ts`, the
 * code the server draws them with (bundled in, never a copy), and writes text as `textContent`.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { checkSurface, createCatalog } from "@cloudhal/core-ts/surfaces";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";
import { renderSurface } from "../src/surfaces.ts";

interface El {
  textContent: string | null;
  innerHTML: string;
  value: string;
  checked: boolean;
  getAttribute(name: string): string | null;
  click(): void;
  dispatchEvent(e: unknown): boolean;
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    querySelector(s: string): El | null;
    querySelectorAll(s: string): Iterable<El & { remove(): void }>;
  };
  Event: new (type: string, init: { bubbles: boolean }) => unknown;
};

const call = (name: string, args: Record<string, unknown>) => ({ call: name, args });
// a choose case is a value or a binding, so the two column sets live in the data
const PRICE = (field: string) => [
  { field: "name", label: "Plan", sortable: true },
  { field, label: "Price", format: "currency", currency: "USD", align: "end", sortable: true },
];
const COLUMNS = { monthly: PRICE("monthly"), yearly: PRICE("yearly") };
const PLANS = [
  { name: "Team", monthly: 30, yearly: 300 },
  { name: "Free", monthly: 0, yearly: 0 },
  { name: "Pro", monthly: 12, yearly: 99 },
];
const surface = (billing: string): SurfaceSection =>
  ({
    id: "sec_tablelive1",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["billing", "plans"] },
      {
        id: "billing",
        component: "Toggle",
        props: { label: "Billing", options: ["monthly", "yearly"], value: { path: "/billing" } },
      },
      {
        id: "plans",
        component: "Table",
        props: {
          caption: "Plans",
          rows: { path: "/plans" },
          columns: call("choose", {
            value: { path: "/billing" },
            cases: { monthly: { path: "/columns/monthly" }, yearly: { path: "/columns/yearly" } },
          }),
          sort: { field: "name", order: "ascending" },
        },
      },
    ],
    data: { billing, plans: PLANS, columns: COLUMNS },
  }) as unknown as SurfaceSection;

const tbody = () => dom.document.querySelector("tbody")?.innerHTML ?? "";
const serverBody = (billing: string) => {
  const html = renderSurface(surface(billing), { media: { locale: "en" } });
  return html.slice(html.indexOf("<tbody>") + 7, html.indexOf("</tbody>"));
};
const firstColumn = () =>
  [...dom.document.querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent);
const prices = () =>
  [...dom.document.querySelectorAll("tbody tr td:nth-child(2)")].map((td) => td.textContent);
const dataUrl = (code: string) =>
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;

/**
 * The server's HTML with the surface runtime running. The runtime runs as a constant string (what
 * a browser does with it); a function body can't `import()` here, so its import of the table
 * module goes through a hook that imports the served code.
 */
function mount(billing = "monthly"): void {
  dom.document.body.innerHTML = renderSurface(surface(billing), { media: { locale: "en" } });
  for (const script of dom.document.querySelectorAll('script[type="module"]')) script.remove();
  const table = clientModule("table");
  const hook = globalThis as unknown as { chTable: () => Promise<unknown> };
  hook.chTable = () => import(/* @vite-ignore */ dataUrl(`${table.code}\n//${++loads}`));
  const code = SURFACE_SCRIPT.code.replace(`import("${table.path}")`, "globalThis.chTable()");
  expect(code).not.toBe(SURFACE_SCRIPT.code);
  new Function(code)();
}
let loads = 0;

function choose(option: string): void {
  const radio = dom.document.querySelector(`input[value="${option}"]`) as El;
  radio.checked = true;
  radio.dispatchEvent(new dom.Event("change", { bubbles: true }));
}

afterEach(() => {
  dom.document.body.innerHTML = "";
});

describe("a live Table's markup (RFC-0055 §10)", () => {
  it("carries its raw props only in a live surface with bound rows", () => {
    expect(checkSurface(surface("monthly"), createCatalog()).issues).toEqual([]);
    const html = renderSurface(surface("monthly"), { media: { locale: "en" } });
    const raw = html.match(/data-ch-table="([^"]*)"/)?.[1] ?? "";
    expect(JSON.parse(raw.replaceAll("&quot;", '"'))).toMatchObject({
      rows: { path: "/plans" },
      columns: { call: "choose" },
    });
    // a static surface (nothing live) keeps the table as drawn
    const still = surface("monthly");
    still.components = still.components.filter(
      (c) => c.id !== "billing",
    ) as SurfaceSection["components"];
    (still.components[0] as { children: string[] }).children = ["plans"];
    expect(renderSurface(still, { media: { locale: "en" } })).not.toContain("data-ch-table");
  });
});

describe("the live redraw (surface.12 + table.2.js)", () => {
  it("redraws the rows when a Toggle read through choose changes, as the server draws them", async () => {
    mount("monthly");
    expect(tbody()).toBe(serverBody("monthly"));
    await vi.waitFor(() =>
      expect(dom.document.querySelector('[data-slot="table-sort"]')).not.toBeNull(),
    );
    choose("yearly");
    await vi.waitFor(() => expect(prices()).toEqual(["$0.00", "$99.00", "$300.00"]));
    expect(firstColumn()).toEqual(["Free", "Pro", "Team"]);
    // the same rows, cells and attributes the server draws for that data
    expect(tbody()).toBe(serverBody("yearly"));
    choose("monthly");
    await vi.waitFor(() => expect(tbody()).toBe(serverBody("monthly")));
  });

  it("keeps the reader's sort across a redraw", async () => {
    mount("monthly");
    await vi.waitFor(() =>
      expect(dom.document.querySelector('[data-slot="table-sort"]')).not.toBeNull(),
    );
    const price = [...dom.document.querySelectorAll('[data-slot="table-sort"]')][1] as El;
    price.click();
    expect(firstColumn()).toEqual(["Free", "Pro", "Team"]);
    price.click();
    expect(firstColumn()).toEqual(["Team", "Pro", "Free"]);
    choose("yearly");
    await vi.waitFor(() => expect(prices()).toEqual(["$300.00", "$99.00", "$0.00"]));
    expect(dom.document.querySelector("thead th:nth-child(2)")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
  });
});

describe("the module carries the server's code (RFC-0055 §10)", () => {
  it("bundles table-cells.ts, writes text only, and pins that file's hash", () => {
    const code = clientModule("table").code;
    expect(code).toMatch(/export\{/);
    expect(code).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval/);
    // Changing table-cells.ts changes the served module: run `node scripts/runtime-modules.ts
    // --update` (a new table.<n>.js) and pin the new hash here.
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.join(here, "../src/surfaces/primitives/table-cells.ts"));
    expect(createHash("sha256").update(source).digest("hex").slice(0, 12)).toBe("e2eb3958300d");
    expect(clientModule("table").path).toBe("/_cloudhal/table.2.js");
    expect(clientModule("table").aliases).toEqual(["/_cloudhal/table.1.js"]);
  });
});
