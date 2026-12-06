---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

A live Table redraws its rows when its data changes (RFC-0055 P5g-b, §10 "Live redraw").
- **Markup.** In a live surface, a Table with bound `rows` carries its raw props in `data-ch-table`, as a live Chart does with `data-ch-chart`.
- **Runtime.** The surface runtime is now `surface.12.js`; the earlier names keep working. It imports the table module the first time a live Table needs it, resolves the props against the data and draws `tbody` again. The rows stay in the reader's current order (the header with `aria-sort`), or else in `sort`'s.
- **Example.** A monthly/yearly Toggle read through `choose` (picking between two column sets in the data) now updates the prices.
- **Table module.** It is now `table.2.js` (1.7 KB gzip, within the 1.8 KB cap); `table.1.js` stays an alias. It bundles `table-cells.ts`, the same self-contained code the server draws rows with (order, cell text, sort keys), and builds cells with `textContent` only. A test pins that file's hash.
- **Checks.** The `sort.field` check skips columns given as a binding, since they are only known when the table is drawn.
