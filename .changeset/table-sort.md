---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

Readers can sort a Table (RFC-0055 P5g-a, catalog 1.2). The new props are a column's `sortable` and the table's `sort: { field, order }`, where `sort.field` must name a column. A table with neither draws as before.
- **Server order.** With `sort` set, the server sorts the rows: numbers, money, percentages and dates by value, text with `Intl.Collator` in the page's language. Empty cells go last, and equal rows keep their data order. Only the sorted column's header has `aria-sort`. With JavaScript off, this order is final.
- **Sort buttons.** A table with a sortable column loads the new `/_cloudhal/table.1.js` (659 B gzip). It wraps each sortable header's text in `button[data-slot=table-sort]` and sorts the rows in place, by the typed key the server writes on the cells (`data-ch-key`) or by the cells' text. It moves `aria-sort` and says the new order in a visually hidden `[data-slot=table-status][role=status]`. The kit strings `tableSortedAscending` and `tableSortedDescending` are in 20 languages; the 19 non-English drafts await review.
- The Chrome tier checks the APG sortable-table pattern, with a broken fixture. Old theme copies gain the new `data-slot` CSS only.
- The live redraw of a bound Table follows in P5g-b.
