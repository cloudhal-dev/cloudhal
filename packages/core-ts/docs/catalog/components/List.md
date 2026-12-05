# List

> A bulleted or numbered list of short plain-text items.

Since catalog 1.0 · stable · content · core tier

## When to use

- To list short points or features.

Not for: rows with several fields → Table; steps with long text → Markdown.

Read with the topics: `icons`.

## Props

| Prop | Values | Description |
|---|---|---|
| `items` | list of text, ≤500, ≤50 (required) | The items, 1–50, each plain text (no markdown). |
| `ordered` | true\|false | true numbers the items (an ordered list). |
| `marker` | marker | bullet (the default), none, or an icon name drawn as each item's marker (check, …). |

## Children

None: it is a leaf.

## Example

```json
{"id":"list","component":"List","props":{"items":["Unlimited pages","Agent access"],"marker":"check"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `list` | `ul` |  |  |
| marker | `list-marker` | `svg` |  |  |

## Accessibility

A ul, or an ol when ordered, with one li per item; icon markers are aria-hidden.

## Without JavaScript

Fully static.

## Don't

- Don't put markdown in items; they are plain text.
