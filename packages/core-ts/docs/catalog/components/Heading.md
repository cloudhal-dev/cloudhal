# Heading

> A heading of level 1–4, optionally with a highlight, gradient or rotating words.

Since catalog 1.0 · stable · content · core tier

## When to use

- To title a page or a section.
- To make a hero headline stand out.

Not for: body text → Text; several paragraphs with subheadings → Markdown.

Read with the topics: `effects`.

## Props

| Prop | Values | Description |
|---|---|---|
| `text` | text, ≤300 (required) | The heading's words. highlight marks the *phrase in asterisks*; rotate-words turns where {words} stands. |
| `level` | integer 1..4 | 1–4, the h1–h4 element (2 by default). One level 1 per page; don't skip levels. |
| `align` | start\|center\|end\|stretch | Text alignment: start (the default), center or end. |
| `effect` | highlight\|gradient-text\|rotate-words | highlight marks a phrase (else the last word), gradient-text paints the brand gradient, rotate-words cycles words. |
| `words` | list of text, ≤40, ≤6 | 2–6 words or short phrases that take turns where {words} stands; only with rotate-words. |

## Children

None: it is a leaf.

## Example

```json
{"id":"heading","component":"Heading","props":{"text":"Plans for every team","level":2}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `heading` | `h2` |  |  |
| highlight | `heading-highlight` | `span` |  |  |
| gradient | `heading-gradient` | `span` |  |  |
| rotate | `heading-rotate` | `span` |  |  |
| rotate-word | `heading-rotate-word` | `span` |  |  |
| split | `heading-split` | `span` |  |  |
| word | `heading-word` | `span` |  |  |
| char | `heading-char` | `span` |  |  |

## Accessibility

An h1–h4 by level (h2 by default). rotate-words and split reveals give screen readers the full text once and hide the moving copy.

## Without JavaScript

Static text; rotate-words shows its first word. highlight and gradient-text are CSS.

## Don't

- Don't skip levels or use more than one level 1 on a page.
- Don't make a heading from bold Text.
