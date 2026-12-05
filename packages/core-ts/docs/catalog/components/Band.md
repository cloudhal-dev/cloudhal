# Band

> A full-width section with a painted background that holds the content at a set width.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To make a full-width section of a landing page.
- To set a hero or a coloured strip apart.

Not for: a framed box inside a section → Card; several hero messages in turn → Carousel hero.

Read with the topics: `effects`.

## Props

| Prop | Values | Description |
|---|---|---|
| `surface` | plain\|muted\|raised\|inverse\|brand\|accent\|gradient\|mesh\|dots\|grid\|noise | The background, from the theme's colours: plain, muted, raised, inverse, brand, accent, gradient, mesh, dots, grid, noise. |
| `tone` | surface\|muted\|brand\|inverse | Older background setting (surface, muted, brand, inverse), kept for existing pages; set surface instead. |
| `ambient` | { kind: aurora\|gradient-shift\|grain\|beams\|particles (required); preset: dots\|links\|stars\|snow\|bubbles\|fireflies; density: low\|medium\|high; colors: brand\|accent\|brand-accent\|neutral; interactive: true\|false } | A moving background: aurora, gradient-shift, grain, beams or particles. Still where motion is off or paused. |
| `anchor` | text | The band's id, so a #anchor link jumps to it: lowercase letters, digits and hyphens. |
| `width` | narrow\|wide\|full | Width of the content inside: narrow (reading width), wide (the default) or full. The background always spans the page. |
| `spacing` | none\|s\|m\|l\|xl | Space above and below the content: s is tight, l and xl are roomier; medium by default. |

## Children

Any components.

## Example

```json
{"id":"band","component":"Band","props":{"surface":"muted","width":"wide","spacing":"xl","anchor":"features"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `band` | `div` |  |  |
| ambient | `band-ambient` | `canvas` |  |  |
| inner | `band-inner` | `div` |  |  |

## Accessibility

A plain div, no landmark role; anchor sets its id for #links. Surfaces keep text contrast; a particles canvas is aria-hidden.

## Without JavaScript

Static: surface, width and spacing are CSS. CSS ambient kinds still show; particles show a still poster.

## Don't

- Don't nest a Band in a Band or a Card.
- Don't give more than one Band per section an ambient background.
