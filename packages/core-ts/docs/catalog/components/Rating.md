# Rating

> A read-only star score with an optional review count; never structured data.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To show a star score a source gives.

Not for: asking readers for a score → a form (RFC-0053); a measurement in a range → Meter.

## Props

| Prop | Values | Description |
|---|---|---|
| `value` | number 0..10 (required) | The score, 0 to max; drawn to the nearest half star. |
| `max` | integer 3..10 | How many stars (3–10); 5 when left out. |
| `count` | integer 0.. | How many reviews the score comes from, shown after the stars. |
| `label` | text, ≤80 | A visible caption, such as Average from verified buyers. |
| `showValue` | true\|false | Shows the number beside the stars (4.5). |
| `size` | s\|m\|l | The stars' size; m when left out. |

## Children

None: it is a leaf.

## Example

```json
{"id":"rating","component":"Rating","props":{"value":4.5,"count":128,"showValue":true,"label":"Average from verified buyers"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `rating` | `span` |  |  |
| stars | `rating-stars` | `span` | img |  |
| star | `rating-star` | `span` |  |  |
| value | `rating-value` | `span` |  |  |
| count | `rating-count` | `span` |  |  |
| label | `rating-label` | `span` |  |  |

## Accessibility

The stars are one image named "Rated 4.5 out of 5" in the page's language (plural-correct); the stars inside are hidden, and the review count is ordinary text.

## Without JavaScript

Complete: the stars, their fill and the label are written on the server.

## Don't

- Don't invent ratings or review counts; use numbers the person gave
- Don't use it to collect ratings from readers
