# Columns

> Two or three columns, one per child, sized by a ratio.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To set text beside an image or a sidebar.
- To split a section into 2–3 unequal columns.

Not for: many equal cards → Grid; a few small items in a line → Row.

## Props

| Prop | Values | Description |
|---|---|---|
| `ratio` | 1-1\|2-1\|1-2\|1-1-1\|1-2-1 | Relative column widths from 48rem: 1-1, 2-1, 1-2, 1-1-1 or 1-2-1; two equal columns by default. |
| `gap` | none\|s\|m\|l\|xl | Space between the children: none, s, m (the default), l or xl. |

## Children

Any components.

## Example

```json
{"id":"columns","component":"Columns","props":{"ratio":"2-1","gap":"l"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `columns` | `div` |  |  |

## Accessibility

A plain div laid out with CSS grid, no role; each child is a column, read in order.

## Without JavaScript

Fully static: one column on phones, the ratio from 48rem.
