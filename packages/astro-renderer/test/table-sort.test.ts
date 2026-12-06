// @vitest-environment happy-dom
/**
 * RFC-0055 P5g-a: a sortable Table. The server draws the rows in `sort`'s order (typed values by
 * value, text by `Intl.Collator`, empty cells last) with `aria-sort` on that column's header alone,
 * and that order is final with JavaScript off. `table.<n>.js` (`runtime-src/table.ts`) puts a button
 * in each sortable header, sorts the rows in place, moves `aria-sort` and says the new order in the
 * table's status line. A table with neither prop draws as before.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import { renderSurface } from "../src/surfaces.ts";

interface El {
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  click(): void;
}
const dom = globalThis as unknown as {
  document: {
    body: { innerHTML: string };
    querySelector(s: string): El | null;
    querySelectorAll(s: string): Iterable<El & { remove(): void }>;
  };
};

const PLANS = [
  { name: "Team", price: 30, start: "2026-03-01" },
  { name: "free", price: 0, start: "2025-12-01" },
  { name: "Pro", price: 12 },
  { name: "Agency 10", price: "" },
  { name: "Agency 9", price: 90, start: "2024-01-15" },
];
const COLUMNS = [
  { field: "name", label: "Plan", sortable: true },
  { field: "price", label: "Price", format: "currency", currency: "USD", sortable: true },
  { field: "start", label: "Since", format: "date" },
];
const section = (props: Record<string, unknown>) =>
  ({
    id: "sec_table00001",
    kind: "surface",
    catalog: "blog@1",
    components: [
      {
        id: "root",
        component: "Table",
        props: { caption: "Plans", rows: { path: "/plans" }, columns: COLUMNS, ...props },
      },
    ],
    data: { plans: PLANS },
  }) as unknown as SurfaceSection;
const draw = (props: Record<string, unknown> = {}, locale = "en") =>
  renderSurface(section(props), { media: { locale } });

const firstColumn = () =>
  [...dom.document.querySelectorAll("tbody tr td:first-child")].map((td) => td.textContent);
const names = (html: string) =>
  [...html.matchAll(/<tr[^>]*><td data-label="Plan"[^>]*>([^<]*)</g)].map((m) => m[1]);

/** Runs the served module as a browser does: a fresh module each time (a cache-busting comment). */
let loads = 0;
const runModule = () =>
  import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(`${clientModule("table").code}\n//${++loads}`).toString("base64")}`
  );

async function mount(props: Record<string, unknown>): Promise<void> {
  dom.document.body.innerHTML = draw(props);
  for (const script of dom.document.querySelectorAll("script")) script.remove();
  await runModule();
}

afterEach(() => {
  dom.document.body.innerHTML = "";
});

describe("Table sort on the server (RFC-0055 §10)", () => {
  it("orders by value or by collation, empty cells last, with aria-sort on that header only", () => {
    const up = draw({ sort: { field: "price", order: "ascending" } });
    expect(names(up)).toEqual(["free", "Pro", "Team", "Agency 9", "Agency 10"]);
    expect(names(draw({ sort: { field: "price", order: "descending" } }))).toEqual([
      "Agency 9",
      "Team",
      "Pro",
      "free",
      "Agency 10",
    ]);
    // text in the page's language, numbers inside text in numeric order
    expect(names(draw({ sort: { field: "name", order: "ascending" } }))).toEqual([
      "Agency 9",
      "Agency 10",
      "free",
      "Pro",
      "Team",
    ]);
    // a date column sorts by time, even when no reader may re-sort it
    expect(names(draw({ sort: { field: "start", order: "ascending" } }))).toEqual([
      "Agency 9",
      "free",
      "Team",
      "Pro",
      "Agency 10",
    ]);
    expect(up.match(/aria-sort=/g)).toHaveLength(1);
    expect(up).toMatch(
      /<th scope="col" aria-sort="ascending" data-ch-sortable="number">Price<\/th>/,
    );
    expect(up).toContain('<th scope="col" data-ch-sortable="text">Plan</th>');
    expect(up).toContain('<th scope="col">Since</th>');
    // typed sortable cells carry their key; text and unsortable ones do not
    expect(up).toContain('data-ch-key="12">$12.00</td>');
    expect(up).not.toMatch(/data-label="(Plan|Since)"[^>]*data-ch-key/);
  });

  it("loads table module and draws the status line only for a sortable table", () => {
    const sortable = draw();
    expect(sortable).toContain(
      `<script type="module" src="${clientModule("table").path}"></script>`,
    );
    expect(sortable).toContain(
      '<span data-slot="table-status" role="status" data-ch-ascending="Sorted by {column}, ascending" data-ch-descending="Sorted by {column}, descending"></span>',
    );
    const plain = draw({ columns: COLUMNS.map(({ sortable: _, ...c }) => c) });
    expect(plain).not.toContain("table module");
    expect(plain).not.toMatch(/table-status|data-ch-sortable|data-ch-key|aria-sort/);
    // a sorted table nobody may re-sort needs no module
    const fixed = draw({
      columns: COLUMNS.map(({ sortable: _, ...c }) => c),
      sort: { field: "price", order: "descending" },
    });
    expect(fixed).not.toContain("table module");
    expect(fixed).toContain('aria-sort="descending"');
    expect(draw({}, "tr")).toContain(
      'data-ch-ascending="{column} sütununa göre artan sırada sıralandı"',
    );
  });
});

describe("the table module (table.<n>.js)", () => {
  it("wraps each sortable header in a button and sorts in place, as the server does", async () => {
    await mount({ sort: { field: "price", order: "ascending" } });
    const buttons = [...dom.document.querySelectorAll('[data-slot="table-sort"]')];
    expect(buttons.map((b) => b.textContent)).toEqual(["Plan", "Price"]);
    expect(buttons.every((b) => b.getAttribute("type") === "button")).toBe(true);
    const [plan, price] = buttons as unknown as [El, El];
    const status = dom.document.querySelector('[data-slot="table-status"]') as El;
    const header = (n: number) => dom.document.querySelector(`thead th:nth-child(${n})`) as El;

    // Price was ascending (the server's order): a press turns it the other way
    price.click();
    expect(firstColumn()).toEqual(["Agency 9", "Team", "Pro", "free", "Agency 10"]);
    expect(header(2).getAttribute("aria-sort")).toBe("descending");
    expect(status.textContent).toBe("Sorted by Price, descending");

    plan.click();
    expect(firstColumn()).toEqual(["Agency 9", "Agency 10", "free", "Pro", "Team"]);
    expect(header(1).getAttribute("aria-sort")).toBe("ascending");
    expect(header(2).hasAttribute("aria-sort")).toBe(false);
    expect(status.textContent).toBe("Sorted by Plan, ascending");

    plan.click();
    expect(firstColumn()).toEqual(["Team", "Pro", "free", "Agency 10", "Agency 9"]);
    expect(status.textContent).toBe("Sorted by Plan, descending");
    // the unsortable column gets no button
    expect(header(3).textContent).toBe("Since");
    expect([...dom.document.querySelectorAll("th button")]).toHaveLength(2);
  });

  it("binds once when loaded under two names, and never writes HTML", async () => {
    await mount({});
    await runModule();
    expect([...dom.document.querySelectorAll('[data-slot="table-sort"]')]).toHaveLength(2);
    expect(clientModule("table").code).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval/);
  });
});
