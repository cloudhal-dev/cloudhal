# Progress

> A labelled bar for progress toward completion, its value in the server's HTML.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To show how far something is toward a goal.

Not for: how far the reader has scrolled → ScrollProgress; a score in a range → Meter.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The visible name of what is progressing; screen readers read it too. |
| `value` | number (required) | How far it is, between 0 and max; may be bound ({path}). |
| `max` | number 0.. | The value at completion, above 0; 100 when left out. |
| `format` | number\|percent | number (the default) shows the value as written, with `unit`; percent shows its share of the range (62 %). |
| `unit` | text, ≤20 | A short unit after the value, such as kg or €; number format only. |
| `valueText` | text, ≤80 | What a screen reader says instead of the number, such as 3 of 5 lessons done; may be bound. |
| `showValue` | true\|false | Shows the value as text beside the label. |
| `tone` | brand\|accent\|neutral\|success | The bar's color role; brand when left out. |

## Children

None: it is a leaf.

## Example

```json
{"id":"progress","component":"Progress","props":{"label":"Raised toward the new roof","value":6200,"max":10000,"unit":"€","showValue":true}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `progress` | `div` | progressbar |  |
| label | `progress-label` | `span` |  |  |
| track | `progress-track` | `span` |  |  |
| indicator | `progress-indicator` | `span` |  |  |
| value | `progress-value` | `span` |  |  |

## Accessibility

role=progressbar named by its label, with aria-valuemin, aria-valuemax, the clamped aria-valuenow and an aria-valuetext (valueText, else the formatted value).

## Without JavaScript

Complete: the bar's length and every ARIA value are written on the server.

## Don't

- Don't invent progress figures; use numbers the person gave
- Don't use it for a score → Meter
