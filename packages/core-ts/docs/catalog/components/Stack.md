# Stack

> A column of children, one under another, with an even gap.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To group a page's parts in one column.
- To keep a heading, text and buttons together.

Not for: side by side → Row; equal cards → Grid; a full-width section → Band.

## Props

| Prop | Values | Description |
|---|---|---|
| `gap` | none\|s\|m\|l\|xl | Space between the children: none, s, m (the default), l or xl. |
| `align` | start\|center\|end\|stretch | How children line up across the column: center also centres their text, end moves them to the end edge. |

## Children

Any components.

## Example

```json
{"id":"stack","component":"Stack","props":{"gap":"m"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `stack` | `div` |  |  |

## Accessibility

A plain div with no role; children keep their own semantics and their order.

## Without JavaScript

Fully static: a CSS flex column.
