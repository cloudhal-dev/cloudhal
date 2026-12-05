# Slider

> A native range input between min and max; the value is written to its path and shown beside it.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To let the reader set a number in a range by dragging.
- To pick a quantity like seats, months or budget.

Not for: an exact number the reader types → NumberField; a slideshow → Carousel.

Read with the topics: `inputs`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The slider's name, shown above it and read by screen readers (e.g. Seats). |
| `min` | number (required) | The lowest value, at the start of the track. |
| `max` | number (required) | The highest value, at the end of the track. |
| `step` | number 0.. | How much one move changes the value: 1 when left out, 0 for any value. |
| `value` | number (required) | The starting value, between min and max; bind it ({path}) so results can use what the reader picks. |
| `valueText` | text, ≤80 | The value in words, read by screen readers and shown beside the slider instead of the bare number (e.g. 5 seats). Bind it to a pluralize or formatNumber of value's path so it follows the slider. |

## Children

None: it is a leaf.

## Example

```json
{"id":"slider","component":"Slider","props":{"label":"Seats","min":1,"max":50,"step":1,"value":5}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `slider` | `label` |  |  |
| label | `slider-label` | `span` |  |  |
| control | `slider-control` | `span` |  |  |
| value | `slider-value` | `output` |  |  |

## Accessibility

A native range input inside a label element, so the label names it; arrow keys, Page Up/Down, Home and End move it. The shown number is hidden from screen readers (the input announces its value); valueText becomes aria-valuetext, kept equal to what is shown.

## Without JavaScript

The slider moves, but the number beside it stays at the starting value and nothing computed from it changes.

## Don't

- Don't use Slider for a slideshow → Carousel
- Don't use Slider when the exact number matters → NumberField
