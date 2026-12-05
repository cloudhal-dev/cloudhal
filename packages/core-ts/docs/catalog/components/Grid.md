# Grid

> Children in equal columns that drop to fewer on small screens.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To show cards or features in equal columns.
- To lay out many items of the same kind.

Not for: unequal column widths → Columns; items the reader swipes through → Carousel rail.

## Props

| Prop | Values | Description |
|---|---|---|
| `columns` | integer 1..6 | Columns on wide screens, 1–6 (2 by default). Phones show one column, small screens two. |
| `gap` | none\|s\|m\|l\|xl | Space between the children: none, s, m (the default), l or xl. |

## Children

Any components.

## Example

```json
{"id":"grid","component":"Grid","props":{"columns":3,"gap":"m"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `grid` | `div` |  |  |

## Accessibility

A plain div laid out with CSS grid, no role; children are read in order, row by row.

## Without JavaScript

Fully static: one column on phones, two from 40rem, the full count from 48rem.

## Don't

- Don't use a Grid for a sidebar beside content; use Columns.
