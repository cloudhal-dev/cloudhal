/**
 * Catalog 1.2 (RFC-0055 §10): the `table` runtime module (`/_cloudhal/table.<n>.js`), loaded by
 * the surface wrapper for a Table with a sortable column. The server already drew the rows in
 * `sort`'s order with `aria-sort` on that column's header, which stays final without this module.
 *
 * - Each header marked `data-ch-sortable` gets its text wrapped in
 *   `button[type=button][data-slot=table-sort]`.
 * - A press sorts the rows in place: ascending first, then the other way. A `number` column sorts
 *   by its cells' `data-ch-key` (the typed value the server wrote), a `text` column by the cells'
 *   text through `Intl.Collator` in the table's language, as the server does. Empty cells go last;
 *   equal rows keep their current order.
 * - `aria-sort` moves to the pressed header (no other header has one), and the table's status line
 *   (`[data-slot=table-status][role=status]`) says how it is sorted, from the words the server put
 *   on it (`data-ch-ascending`, `data-ch-descending`, with `{column}` for the header's text).
 *
 * - `redraw(wrap, props, locale)` (§10 "Live redraw", table.2): the surface runtime imports this
 *   module for a live Table whose rows are bound (`data-ch-table`) and calls it with the resolved
 *   props whenever the data changes. The rows are drawn again from `table-cells.ts`, the code the
 *   server drew them with, in the reader's current order (the header with `aria-sort`), else in
 *   `sort`'s. The header and the status line stay as they are.
 *
 * Binds by `data-slot` only (§3 rule 9). Rows move as nodes; text goes in as `textContent` only.
 * Built by `node scripts/runtime-modules.ts` (never edit the generated file).
 */
import { tableRows } from "../src/surfaces/primitives/table-cells.ts";

interface Keyed {
  readonly tr: Element;
  readonly i: number;
  readonly key: number | string | undefined;
}

function collator(lang: string | undefined): Intl.Collator {
  try {
    return new Intl.Collator(lang, { numeric: true });
  } catch {
    return new Intl.Collator(undefined, { numeric: true });
  }
}

for (const wrap of document.querySelectorAll('[data-slot="table"]')) {
  const status = wrap.querySelector('[data-slot="table-status"]');
  const body = wrap.querySelector("tbody");
  const heads = [...wrap.querySelectorAll("thead th")];
  // a page that loads the module under two names (two module scopes) binds a table once
  if (!status || !body || wrap.querySelector('[data-slot="table-sort"]')) continue;
  const text = collator(wrap.closest("[lang]")?.getAttribute("lang") || undefined);
  heads.forEach((th, col) => {
    const type = th.getAttribute("data-ch-sortable");
    if (!type) return;
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("data-slot", "table-sort");
    button.append(...th.childNodes);
    th.append(button);
    button.addEventListener("click", () => {
      const order = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
      const dir = order === "ascending" ? 1 : -1;
      const rows: Keyed[] = [...body.children].map((tr, i) => {
        const cell = tr.children[col];
        const raw = type === "number" ? cell?.getAttribute("data-ch-key") : cell?.textContent;
        const key = raw == null || raw === "" ? undefined : type === "number" ? Number(raw) : raw;
        return { tr, i, key };
      });
      rows.sort((a, b) => {
        if (a.key === undefined || b.key === undefined)
          return a.key === b.key ? a.i - b.i : a.key === undefined ? 1 : -1;
        const by =
          typeof a.key === "number" && typeof b.key === "number"
            ? a.key - b.key
            : text.compare(String(a.key), String(b.key));
        return by === 0 ? a.i - b.i : by * dir;
      });
      body.append(...rows.map((r) => r.tr));
      for (const h of heads) h.removeAttribute("aria-sort");
      th.setAttribute("aria-sort", order);
      status.textContent = (status.getAttribute(`data-ch-${order}`) ?? "").replace(
        "{column}",
        button.textContent ?? "",
      );
    });
  });
}

/** Draws a live table's rows again from its resolved props, keeping the reader's sort. */
export function redraw(wrap: Element, props: Record<string, unknown>, locale: string): void {
  const body = wrap.querySelector("tbody");
  if (!body) return;
  // the header the server drew from the same columns (objects only, at most 8)
  const columns = (Array.isArray(props.columns) ? props.columns : [])
    .filter(
      (c): c is Record<string, unknown> => typeof c === "object" && c !== null && !Array.isArray(c),
    )
    .slice(0, 8);
  const heads = [...wrap.querySelectorAll("thead th")];
  const at = heads.findIndex((th) => th.hasAttribute("aria-sort"));
  const field = columns[at]?.field;
  const order = heads[at]?.getAttribute("aria-sort");
  const sort = field === undefined ? props.sort : { field, order };
  body.replaceChildren(
    ...tableRows(props, locale, sort).map((r) => {
      const tr = document.createElement("tr");
      if (r.marked) tr.setAttribute("data-highlight", "yes");
      for (const cell of r.cells) {
        const td = document.createElement("td");
        for (const [k, v] of cell.attrs) td.setAttribute(k, v);
        td.textContent = cell.text;
        tr.append(td);
      }
      return tr;
    }),
  );
}
