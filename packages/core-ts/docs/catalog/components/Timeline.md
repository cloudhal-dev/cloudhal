# Timeline

> Dated events down a rail, newest or oldest first as written; static.

Since catalog 1.2 · experimental · content · extended tier

## When to use

- To list dated events in order: history, changelog.
- To show milestones.

Not for: steps of a process → List with ordered; a story told while scrolling → Scrolly.

Read with the topics: `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `items` | list of { date: text, ≤10; title: text, ≤120 (required); text: markdown, ≤600; href: url, ≤2048; icon: icon; tone: neutral\|brand\|accent\|success\|warning }, ≤24 (required) | 1–24 events in the order to show them, or a binding ({path}) to an entry list or a data list. |
| `dateStyle` | year\|month\|day | How much of each date shows: year, month or day; left out, each date shows what it has (2024, 2024-05, 2024-05-17). |
| `level` | integer 2..4 | Makes each title a heading of this level (2–4); left out, titles are plain text. |

## Children

None: it is a leaf.

## Example

```json
{"id":"timeline","component":"Timeline","props":{"items":[{"date":"2019","title":"Founded in a garage"},{"date":"2022-03","title":"First shop opens","tone":"brand"},{"date":"2025-06-01","title":"Ships to every country","text":"Orders now reach 40 countries."}],"level":3}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `timeline` | `ol` |  |  |
| item | `timeline-item` | `li` |  |  |
| marker | `timeline-marker` | `span` |  |  |
| time | `timeline-time` | `time` |  |  |
| title | `timeline-title` | `p` |  |  |
| body | `timeline-body` | `div` |  |  |

## Accessibility

An ordered list; each date is a time element with a machine-readable datetime, the marker is hidden from screen readers, and titles become headings only with level.

## Without JavaScript

Complete: dates are formatted on the server in the page's language (UTC); a bound list is resolved there and not redrawn.

## Don't

- Don't invent dates; use the ones the person gave
- Don't use it for numbered instructions → List
