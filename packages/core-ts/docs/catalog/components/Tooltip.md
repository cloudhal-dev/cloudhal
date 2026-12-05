# Tooltip

> A short text shown when the reader points at or focuses the Button or Link named in `for`.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To give a short hint on a Button or Link.

Not for: anything the reader must read → Text on the page; a panel with links → Popover.

Read with the topics: `overlays`.

## Props

| Prop | Values | Description |
|---|---|---|
| `text` | text, ≤160 (required) | The hint; it repeats what is on the page, never replaces it. |
| `for` | text (required) | The id of the Button or Link it describes. |

## Children

None: it is a leaf.

## Example

```json
{"id":"tooltip","component":"Tooltip","props":{"text":"Billed yearly","for":"price-note"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `tooltip` | `div` | tooltip | :popover-open |

## Accessibility

A popover="hint" with role tooltip; its trigger gets interestfor and aria-describedby, so screen readers read the text with the Button or Link. It shows on hover or focus natively, or through the overlay module, kept to WCAG 1.4.13: the pointer can move onto it, it stays while hovered or focused, and Escape hides it.

## Without JavaScript

Browsers with interestfor show it; others never show it, but screen readers still read it through aria-describedby.

## Don't

- Don't put links, buttons or the only copy of information in it
