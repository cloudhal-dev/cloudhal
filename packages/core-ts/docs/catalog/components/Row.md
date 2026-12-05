# Row

> Children side by side in one line that wraps on small screens.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To put a few items side by side.
- To line up buttons or badges.

Not for: equal-width cards → Grid; two or three unequal columns → Columns; scrolling logos → Marquee.

## Props

| Prop | Values | Description |
|---|---|---|
| `gap` | none\|s\|m\|l\|xl | Space between the children: none, s, m (the default), l or xl. |
| `align` | start\|center\|end\|stretch | How children line up vertically: centred by default; end aligns them to the bottom. |
| `justify` | start\|center\|end\|between | Where children sit along the row: start, center, end, or between (spread to both ends). |
| `wrap` | true\|false | false keeps the children on one line, even on small screens; by default they wrap. |

## Children

Any components.

## Example

```json
{"id":"row","component":"Row","props":{"gap":"s","justify":"start","wrap":true}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `row` | `div` |  |  |

## Accessibility

A plain div with no role; the reading order is the children's order, also when they wrap.

## Without JavaScript

Fully static: a CSS flex row.
