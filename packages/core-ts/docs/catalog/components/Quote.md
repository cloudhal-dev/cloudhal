# Quote

> A quotation with who said it and their role.

Since catalog 1.0 · stable · content · core tier

## When to use

- To show a testimonial or a quotation.

Not for: several testimonials to browse → Carousel testimonials; a lead paragraph → Text size l.

## Props

| Prop | Values | Description |
|---|---|---|
| `text` | markdown, ≤2000 (required) | The quoted words, as markdown. |
| `cite` | text, ≤120 | Who said it. |
| `role` | text, ≤120 | The speaker's role or company, shown after the name. |

## Children

None: it is a leaf.

## Example

```json
{"id":"quote","component":"Quote","props":{"text":"It just works.","cite":"Ayşe Yılmaz","role":"Editor"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `quote` | `figure` |  |  |

## Accessibility

A figure with a blockquote, and a figcaption holding the name in a cite element and the role.

## Without JavaScript

Fully static.

## Don't

- Don't invent quotes or names; use the ones the owner gave.
