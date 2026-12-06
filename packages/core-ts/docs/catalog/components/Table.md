# Table

> A real table of rows from the surface's data with formatted columns; on phones each row becomes a card.

Since catalog 1.0 · stable · content · extended tier

## When to use

- To compare items side by side in rows and columns.
- To list plans, prices or specs with exact values.

Not for: a trend or share at a glance → Chart; a few items with pictures → Grid of Cards.

Read with the topics: `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `caption` | text, ≤160 (required) | The table's name, shown above it and read by screen readers (e.g. Plans compared). |
| `rows` | list of text, ≤50 (required) | Bind it ({path}) to a list of objects in the surface's data, one per row (at most 50). |
| `columns` | list of { field: text, ≤60 (required); label: text, ≤60 (required); align: start\|end; format: text\|number\|currency\|percent\|date; currency: text; digits: integer 0..6; hideOnPhone: true\|false; sortable: true\|false }, ≤8 (required) | 1–8 columns in order: field and label, then align, format (number, currency, percent, date), digits, hideOnPhone and sortable (a header button readers sort by). |
| `highlight` | { field: text, ≤60 (required); equals: text, ≤120 (required) } | Tints the rows whose field equals this value (e.g. the recommended plan); visual only, so say why in the table. |
| `striped` | true\|false | Shades every other row, which helps reading across wide tables. |
| `sort` | { field: text, ≤60 (required); order: ascending\|descending (required) } | The rows' order as drawn: field names a column, order ascending or descending (numbers, money, percentages and dates by value, text in the page's language). Columns with sortable: true let readers re-sort. |

## Children

None: it is a leaf.

## Example

```json
{"id":"table","component":"Table","props":{"caption":"Plans compared","rows":{"path":"/plans"},"columns":[{"field":"name","label":"Plan"},{"field":"price","label":"Price","align":"end","format":"currency","currency":"USD"}],"highlight":{"field":"name","equals":"Pro"}}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `table` | `div` |  |  |
| table | `table-table` | `table` |  |  |
| sort | `table-sort` | `button` |  |  |
| status | `table-status` | `span` | status |  |

## Accessibility

A native table: caption is its caption element and every column has a header (th scope col). highlight and striped are visual only. On phones the header row is visually hidden and each cell shows its column's label. A sorted column's header has aria-sort; a sortable one's text is a button, and a status line says how the rows are sorted after each press.

## Without JavaScript

Everything shows: the table is drawn on the server, in sort's order; the sort buttons need JavaScript.

## Don't

- Don't fake a table with Markdown or a Grid of Text
- Don't show more than four columns on phones; give the skippable ones hideOnPhone
