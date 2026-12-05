# Card

> A framed group of children; with href, the whole card is one link.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To frame one item: a feature, a plan or a post.
- To make a whole box a link.

Not for: a full-width section → Band; grouping without a frame → Stack.

Read with the topics: `effects`.

## Props

| Prop | Values | Description |
|---|---|---|
| `surface` | plain\|muted\|raised\|inverse\|brand\|accent\|gradient\|mesh\|dots\|grid\|noise | The card's background, from the theme's colours (plain, muted, raised, brand, gradient, …). |
| `tone` | surface\|muted\|brand\|inverse | Older background setting (surface, muted, brand, inverse), kept for existing pages; set surface instead. |
| `href` | url, ≤2048 | Makes the whole card one link: https, mailto, tel, a /site-path or #anchor. |
| `ambient` | { kind: aurora\|gradient-shift\|grain\|beams (required); preset: dots\|links\|stars\|snow\|bubbles\|fireflies; density: low\|medium\|high; colors: brand\|accent\|brand-accent\|neutral; interactive: true\|false } | A moving background of the CSS kinds: aurora, gradient-shift, grain or beams (no particles). |

## Children

Any components.

## Example

```json
{"id":"card","component":"Card","props":{"surface":"raised"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `card` | `div` |  |  |

## Accessibility

A div, or one a element when href is set, named by all of its text.

## Without JavaScript

Fully static.

## Don't

- Don't put a Button or Link inside a Card with href: the card is already a link.
