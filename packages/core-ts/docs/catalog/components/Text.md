# Text

> A paragraph of markdown text, in three sizes.

Since catalog 1.0 · stable · content · core tier

## When to use

- To write a paragraph or a short lead.
- To add a note under a heading.

Not for: subheadings and lists → Markdown; a big number → Stat; a quotation → Quote.

## Props

| Prop | Values | Description |
|---|---|---|
| `text` | markdown, ≤4000 (required) | The paragraph as markdown (bold, italic, links); never HTML. May be bound to data or a computed result. |
| `size` | s\|m\|l | s (small print), m (the default) or l (a lead, with a shorter line length). |
| `muted` | true\|false | true shows it in a quieter colour, for notes and captions. |
| `align` | start\|center\|end\|stretch | Text alignment: start (the default), center or end. |

## Children

None: it is a leaf.

## Example

```json
{"id":"text","component":"Text","props":{"text":"Start free, upgrade when you grow.","size":"l"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `text` | `div` |  |  |
| split | `text-split` | `span` |  |  |
| word | `text-word` | `span` |  |  |
| char | `text-char` | `span` |  |  |

## Accessibility

A div with the markdown's elements (p, strong, a); a bound value in a live surface is plain text the runtime updates.

## Without JavaScript

Static; a bound or computed value shows the value it had when the page was drawn.

## Don't

- Don't fake a table, a list of choices or a button with Text.
