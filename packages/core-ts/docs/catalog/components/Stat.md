# Stat

> A big number with a label and an optional line of detail.

Since catalog 1.0 · stable · content · core tier

## When to use

- To show a key number with its label.
- To show a calculator's result.

Not for: a number that counts up → Counter; numbers to compare → Chart or Table.

Read with the topics: `icons`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `value` | text, ≤40 (required) | The number as text (99.9%, 3×, $12); may be bound to a computed result. |
| `label` | text, ≤80 (required) | What the number measures. |
| `detail` | text, ≤160 | A short line of context under the label. |
| `icon` | icon | An icon of the set, by name, shown with the text; decorative, screen readers skip it. |

## Children

None: it is a leaf.

## Example

```json
{"id":"stat","component":"Stat","props":{"value":"99.9%","label":"Uptime"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `stat` | `div` |  |  |
| icon | `stat-icon` | `span` |  |  |
| value | `stat-value` | `span` |  |  |
| label | `stat-label` | `span` |  |  |
| detail | `stat-detail` | `span` |  |  |

## Accessibility

A div of spans read in order: value, label, detail; the icon is aria-hidden. No live region.

## Without JavaScript

Static; a computed value shows the result it had when the page was drawn.
