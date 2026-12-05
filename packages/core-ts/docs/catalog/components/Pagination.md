# Pagination

> Links between the pages of one entry list on this surface, each page its own address.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To page through a long list of posts.

Not for: a few items the reader swipes through → Carousel; moving between steps of one story → Scrolly.

Read with the topics: `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `source` | text, ≤64 (required) | The data key of the entry list to page: a `$source: entries` value of this surface's data. |
| `variant` | numbers\|compact | numbers lists the pages with gaps (1 … 4 5 6 … 10); compact shows only Previous, Page 2 of 7 and Next. |
| `siblings` | integer 0..2 | How many page numbers show on each side of the current one (numbers only); 1 when left out. |
| `align` | start\|center\|end | Where the links sit in the row: start, center or end. |

## Children

None: it is a leaf.

## Example

```json
{"id":"pagination","component":"Pagination","props":{"source":"posts","variant":"numbers","align":"center"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `pagination` | `nav` |  |  |
| list | `pagination-list` | `ul` |  |  |
| previous | `pagination-previous` | `a` |  |  |
| item | `pagination-item` | `a` |  |  |
| ellipsis | `pagination-ellipsis` | `span` |  |  |
| status | `pagination-status` | `span` |  |  |
| next | `pagination-next` | `a` |  |  |

## Accessibility

A nav landmark named "Pages" in the page's language; each number link is named "Page n" and the current one has aria-current=page. At an end, Previous or Next is plain text, never a dead link.

## Without JavaScript

Plain links to /…/page/<n>; nothing else exists.

## Don't

- Don't add a second Pagination to a page
- Don't use it in an entry body: bodies can't list entries
