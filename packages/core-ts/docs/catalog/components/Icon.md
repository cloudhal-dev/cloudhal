# Icon

> One icon of the curated set, by name.

Since catalog 1.0 · stable · content · core tier

## When to use

- To show a symbol beside text or on its own.

Not for: a photo or illustration → Image; a short status tag → Badge; an icon in a button → Button icon.

Read with the topics: `icons`.

## Props

| Prop | Values | Description |
|---|---|---|
| `name` | icon (required) | The icon's name in the curated set (check, arrow-right, …). |
| `label` | text, ≤60 | Only when the icon stands alone: its name for screen readers. Leave it out next to text. |
| `size` | s\|m\|l\|xl | s, m (the default), l or xl. |
| `tone` | neutral\|brand\|accent\|success\|warning\|danger | Colour: neutral, brand, accent, success, warning or danger. |

## Children

None: it is a leaf.

## Example

```json
{"id":"icon","component":"Icon","props":{"name":"check","size":"m","tone":"brand"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `icon` | `span` |  |  |
| glyph | `icon-glyph` | `svg` |  |  |

## Accessibility

A span with an svg: aria-hidden beside text; with a label, role img and aria-label.

## Without JavaScript

Fully static; an unknown name renders nothing.

## Don't

- Don't use an icon as the only way to say something.
