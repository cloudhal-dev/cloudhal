# ScrollProgress

> A thin bar along the top that fills as the reader scrolls through the page or the section.

Since catalog 1.0 · stable · content · extended tier

## When to use

- To show how far the reader is through a long page.

Read with the topics: `motion`.

## Props

| Prop | Values | Description |
|---|---|---|
| `placement` | page\|section | page: a bar fixed to the top of the screen for the whole page; section: a bar that sticks at the top of this section. |
| `tone` | brand\|accent\|neutral | The bar's colour: brand, accent or neutral (the muted text colour). |

## Children

None: it is a leaf.

## Example

```json
{"id":"scrollprogress","component":"ScrollProgress","props":{"placement":"page","tone":"brand"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `scroll-progress` | `div` |  |  |
| bar | `scroll-progress-bar` | `span` |  |  |

## Accessibility

Decorative: an aria-hidden bar, filled by scroll-driven CSS or, where that is missing, by the motion module. Hidden when the site's motion level is none.

## Without JavaScript

Fills through scroll-driven CSS where the browser has it (Chrome, Safari); elsewhere the bar stays empty.

## Don't

- Don't use more than one placement page bar on a page
