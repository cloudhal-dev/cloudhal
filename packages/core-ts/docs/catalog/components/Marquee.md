# Marquee

> A row of 3 or more children that scrolls sideways by itself, in a loop.

Since catalog 1.0 · stable · layout · extended tier

## When to use

- To pass logos or quotes by in a row that moves itself.

Not for: the reader moves through the items → Carousel rail; a still row of logos → Row.

Read with the topics: `effects`, `motion`.

## Props

| Prop | Values | Description |
|---|---|---|
| `speed` | slow\|normal\|fast | How fast the row moves: slow (52 s a loop), normal (34 s) or fast (20 s). |
| `direction` | start\|end | Which way the row moves: start (the usual way) or end (reversed). |
| `pauseOnHover` | true\|false | Stops the row while the pointer is on it or focus is inside; on unless set to false. |
| `gap` | none\|s\|m\|l\|xl | Space between the items; larger values spread them out. |

## Children

Any components.

## Example

```json
{"id":"marquee","component":"Marquee","props":{"speed":"slow","direction":"start","pauseOnHover":true,"gap":"l"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `marquee` | `div` |  |  |
| track | `marquee-track` | `div` |  |  |

## Accessibility

A div row read once: the motion module copies the children for a seamless loop and marks the copies aria-hidden and inert. It moves only at standard or expressive motion without reduced motion, pauses on hover or focus inside (pauseOnHover), and the renderer's pause control stops it.

## Without JavaScript

A still row that wraps, every item visible.

## Don't

- Don't put links people need or text they must read in it
- Don't use more than two loops on a page
