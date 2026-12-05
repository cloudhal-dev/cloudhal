# Markdown

> Longer text in markdown: headings, lists, links and code.

Since catalog 1.0 · stable · content · core tier

## When to use

- To write longer text with subheadings and lists.

Not for: one paragraph → Text; rows and columns of data → Table.

## Props

| Prop | Values | Description |
|---|---|---|
| `content` | markdown (required) | Markdown with headings, lists, links and code; never HTML. |

## Children

None: it is a leaf.

## Example

```json
{"id":"markdown","component":"Markdown","props":{"content":"## Why\n\n- Fast\n- Safe"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `markdown` | `div` |  |  |

## Accessibility

Each markdown construct becomes its HTML element (h2–h6, ul/ol, a, code), so the semantics come from the markdown.

## Without JavaScript

Fully static.

## Don't

- Don't draw tables or forms in markdown; use Table or the input components.
