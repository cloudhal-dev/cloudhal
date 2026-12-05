# Carousel

> A scroll-snap track of slides, one per child, with arrows and markers: a hero, a rail of cards, an image gallery or testimonials.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To show slides a reader moves through.
- To scroll cards, logos or quotes sideways in a row.
- To show a gallery of images one at a time.

Not for: items the reader scans at once → Grid; a row that moves by itself → Marquee; images that open large → Lightbox.

Read with the topics: `motion`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | Names the carousel for screen readers (e.g. Customer stories). |
| `variant` | hero\|rail\|gallery\|testimonials | hero: 2–5 full-width slides; rail: 2–12 cards side by side; gallery: images one at a time; testimonials: centred quotes. |
| `perView` | integer 1..4 | A rail's slides in view at once, 1–4; fewer on narrow screens. |
| `itemWidth` | s\|m\|l | A rail's slide width (s, m or l) when perView is not set; as many show as fit. |
| `peek` | none\|s\|m | How much of the next slide shows at the edge, hinting there is more: none, s or m. |
| `align` | start\|center | Where slides line up in the track: start or center. |
| `gap` | none\|s\|m\|l\|xl | Space between slides. |
| `aspect` | 16:9\|21:9\|4:3\|1:1\|3:4 | One frame size for every slide, required for hero and gallery: 16:9, 21:9, 4:3, 1:1 or 3:4. |
| `controls` | both\|arrows\|markers\|none | Which controls show: both (arrows and markers), arrows, markers or none. |
| `markers` | numbers\|dots\|thumbs | How the markers look: numbers, dots or thumbs (a gallery's small images). |
| `loop` | true\|false | A hero only: the arrows wrap from the last slide to the first and back. |
| `autoplay` | off\|slow\|normal | A hero only: moves on by itself (slow 8 s, normal 6 s) where motion allows; off unless the owner asks. |

## Children

Any components.

## Example

```json
{"id":"carousel","component":"Carousel","props":{"label":"Customer stories","variant":"rail","peek":"s","gap":"m"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `carousel` | `section` | region |  |
| rotate | `carousel-rotate` | `button` |  |  |
| track | `carousel-track` | `div` |  |  |
| slide | `carousel-slide` | `div` | group |  |
| controls | `carousel-controls` | `div` |  |  |
| arrow | `carousel-arrow` | `button` |  |  |
| markers | `carousel-markers` | `nav` |  |  |
| marker | `carousel-marker` | `a` |  | data-current |

## Accessibility

APG carousel: a region named by `label` with the roledescription carousel; each slide a group named "n of total"; the track is focusable, so arrow keys scroll it; markers are links, the one in view aria-current. The carousel module reveals the arrows (aria-disabled at the ends), names the slide in a polite live region after the reader moves, and makes out-of-view hero and gallery slides inert. An autoplaying hero puts its rotation control first in Tab order, plays only at standard or expressive motion without reduced motion, pauses on hover and stops for good on focus, a press or a swipe.

## Without JavaScript

A scroll-snap track: every slide is reachable by scrolling or swiping and through the marker links; the arrows stay hidden and nothing plays.

## Don't

- Don't put the only way to something on a later slide
- Don't turn autoplay on unless the owner asks
- Don't use a hero carousel where one static Band will do
