# Badge

> A small tag with a short label, coloured by tone.

Since catalog 1.0 · stable · content · core tier

## When to use

- To tag an item with a short status or label.

Not for: a big number → Stat; a link → Link.

Read with the topics: `icons`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤40 (required) | The badge's short text; it must carry the meaning, not the colour. |
| `tone` | neutral\|info\|success\|warning\|danger | Colour: neutral (the default), info, success, warning or danger. |
| `icon` | icon | An icon of the set, by name, shown with the text; decorative, screen readers skip it. |

## Children

None: it is a leaf.

## Example

```json
{"id":"badge","component":"Badge","props":{"label":"New","tone":"info"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `badge` | `span` |  |  |
| icon | `badge-icon` | `svg` |  |  |

## Accessibility

A span with its label as text; the icon is aria-hidden. The tone is colour only, so the label must say it.

## Without JavaScript

Fully static.
