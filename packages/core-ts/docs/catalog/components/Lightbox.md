# Lightbox

> A grid of thumbnails that open large in a modal, one image at a time, with previous and next.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To open images large, one at a time.
- To let the reader enlarge photos in a grid.

Not for: slides the reader swipes through in place → Carousel gallery; one image → Image.

Read with the topics: `overlays`.

## Props

| Prop | Values | Description |
|---|---|---|
| `title` | text, ≤120 | Names the set of images for screen readers; a generic word when left out. |
| `items` | list of { asset: asset (required); alt: text, ≤300 (required); caption: text, ≤300 }, ≤24 (required) | The images, 1–24: each an asset with alt text and an optional caption. |
| `start` | integer 0..23 | Which image (0 is the first) the large view shows to begin with. |

## Children

None: it is a leaf.

## Example

```json
{"id":"lightbox","component":"Lightbox","props":{"title":"The bakery","items":[{"asset":"asset:ast_example01","alt":"Loaves cooling on a rack"}]}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `lightbox` | `div` |  |  |
| grid | `lightbox-grid` | `ul` |  |  |
| thumb | `lightbox-thumb` | `a` |  |  |
| dialog | `lightbox-dialog` | `dialog` |  | :open |
| head | `lightbox-head` | `header` |  |  |
| count | `lightbox-count` | `span` |  |  |
| close | `lightbox-close` | `button` |  |  |
| stage | `lightbox-stage` | `div` |  |  |
| item | `lightbox-item` | `figure` |  |  |
| nav | `lightbox-nav` | `div` |  |  |
| prev | `lightbox-prev` | `button` |  |  |
| next | `lightbox-next` | `button` |  |  |

## Accessibility

A list of thumbnail links (aria-haspopup dialog) named by `title`, and a native modal <dialog> with every image. The overlay module opens it at the chosen image; previous and next buttons and the arrow keys (mirrored right to left) move through, a polite count says "2 / 5", and Escape or a click outside closes it.

## Without JavaScript

Each thumbnail is a link to its full image.

## Don't

- Don't leave alt empty: each image's alt says what it shows
