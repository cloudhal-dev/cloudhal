# Counter

> A number with an optional prefix, suffix and label that counts up once as it comes into view.

Since catalog 1.0 · stable · content · extended tier

## When to use

- To count a key number up as it comes into view.

Not for: a figure that stays still → Stat.

Read with the topics: `effects`, `motion`.

## Props

| Prop | Values | Description |
|---|---|---|
| `value` | number -1000000000000..1000000000000 (required) | The final number: written in the page and counted up to. |
| `from` | number -1000000000000..1000000000000 | Where the count starts; 0 when left out. |
| `decimals` | integer 0..3 | Digits after the decimal point, 0–3. |
| `prefix` | text, ≤8 | Text before the number, like $ (up to 8 characters). |
| `suffix` | text, ≤16 | Text after the number, like + or % (up to 16 characters). |
| `label` | text, ≤80 | What the number counts, shown under it (e.g. Freelancers). |
| `duration` | fast\|normal\|slow | How long the count takes: fast (0.9 s), normal (1.5 s) or slow (2.2 s). |

## Children

None: it is a leaf.

## Example

```json
{"id":"counter","component":"Counter","props":{"value":38000,"prefix":"","suffix":"+","label":"Freelancers"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `counter` | `div` |  |  |
| value | `counter-value` | `span` |  |  |
| num | `counter-num` | `span` |  |  |
| hold | `counter-hold` | `span` |  |  |
| live | `counter-live` | `span` |  |  |
| label | `counter-label` | `span` |  |  |

## Accessibility

Screen readers read the final number from hidden text; the counting copy is aria-hidden, and a hidden copy holds its width so nothing shifts. It counts once, as 40 % of it comes into view, only where the site's motion level and the reader's reduced-motion setting let things move.

## Without JavaScript

The final number, formatted for the page's language, with its prefix, suffix and label.
