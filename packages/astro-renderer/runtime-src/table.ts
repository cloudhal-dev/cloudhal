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
 * Binds by `data-slot` only (§3 rule 9). Rows move as nodes; text goes in as `textContent` only.
 * Built by `node scripts/runtime-modules.ts` (never edit the generated file).
 */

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
