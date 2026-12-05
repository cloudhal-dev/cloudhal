# Image

> An image from the media library in a frame of a set shape, with an optional caption.

Since catalog 1.0 · stable · content · core tier

## When to use

- To show a photo or an illustration from the library.

Not for: several images to browse → Carousel gallery; enlarge on click → Lightbox; a small symbol → Icon.

## Props

| Prop | Values | Description |
|---|---|---|
| `asset` | asset (required) | The image, as asset:<id> from the media library. |
| `alt` | text, ≤300 | What the image shows, for screen readers. Left empty, the asset's own alt text is used. |
| `caption` | text, ≤300 | A visible caption under the image. |
| `ratio` | auto\|16:9\|4:3\|1:1\|3:4 | The frame's shape: auto (the image's own), 16:9, 4:3, 1:1 or 3:4. |
| `fit` | cover\|contain\|blur-fill\|color-fill\|natural | How it fills a frame of another shape: cover (the default, crops), contain, blur-fill, color-fill or natural. |

## Children

None: it is a leaf.

## Example

```json
{"id":"image","component":"Image","props":{"asset":"asset:ast_example01","alt":"","ratio":"16:9"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `image` | `figure` |  |  |

## Accessibility

A figure with an img and an optional figcaption. alt comes from this prop, else from the asset (empty for decorative assets).

## Without JavaScript

Fully static; an asset missing from the library renders nothing.

## Don't

- Don't put words people must read only inside an image.
