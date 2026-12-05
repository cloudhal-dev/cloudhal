# Meter

> A labelled bar for a value in a range, its low, high and optimum regions marked on the server.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To show a measurement within a known range.

Not for: completion toward a goal → Progress; a star score → Rating; one headline number → Stat.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The visible name of what is measured; screen readers read it too. |
| `value` | number (required) | The measurement, between min and max; may be bound ({path}). |
| `min` | number | The range's lower end; 0 when left out. |
| `max` | number (required) | The range's upper end, above min. |
| `low` | number | Values at or below it are low. |
| `high` | number | Values at or above it are high. |
| `optimum` | number | The best value; the region it falls in counts as good. |
| `format` | number\|percent | number (the default) shows the value as written, with `unit`; percent shows its share of the range (62 %). |
| `unit` | text, ≤20 | A short unit after the value, such as kg or €; number format only. |
| `valueText` | text, ≤80 | What a screen reader says instead of the number, such as 3 of 5 lessons done; may be bound. |
| `showValue` | true\|false | Shows the value as text beside the label. |

## Children

None: it is a leaf.

## Example

```json
{"id":"meter","component":"Meter","props":{"label":"Battery","value":72,"max":100,"low":20,"high":80,"optimum":90,"format":"percent","showValue":true}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `meter` | `div` | meter |  |
| label | `meter-label` | `span` |  |  |
| track | `meter-track` | `span` |  |  |
| indicator | `meter-indicator` | `span` |  |  |
| value | `meter-value` | `span` |  |  |

## Accessibility

role=meter named by its label, with aria-valuemin, aria-valuemax, the clamped aria-valuenow and an aria-valuetext (valueText, else the formatted value).

## Without JavaScript

Complete: the bar, its region and every ARIA value are written on the server.

## Don't

- Don't invent measurements; use numbers the person gave
- Don't use it for completion → Progress
