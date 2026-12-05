---
"@cloudhal/astro-renderer": minor
---

Catalog 1.1's other P3 upgrades (RFC-0052 §6, #413 P3b). Content without the new props draws as before, with two deliberate exceptions noted below.

- **Accordion `exclusive`:** its Disclosures' `<details>` share `name="<the Accordion's scoped id>"`, the browser's own exclusive accordion.
- **Divider `decorative`:** `role="none"`.
- **Dialog and Drawer `description`:** a `<p data-slot="dialog-description">` (or `drawer-description`) under the header, named by the dialog's `aria-describedby`.
- **Select `placeholder`:** a first `<option value="" disabled>`, selected while the value is none of the options.
- **Slider `valueText`:** the input's `aria-valuetext`, and what the output shows; a bound one follows the data through the runtime.
- **Field helper:** TextField and NumberField `error` draw a `text-field-error`/`number-field-error` part while the field is invalid, after the help in `aria-describedby`. With a bound `invalid`, the part is always there and the runtime keeps its text, empty while valid. `fieldExtras` also returns `error`.
- **Button `pending`:** declared for runtimes (RFC-0053). `platform.css` gives `[data-slot="button"][data-pending]` a progress cursor, and the kit catalog gains `sending` (English only until the next `pnpm i18n:import`).
- **Carousel:** each marker link is now the `carousel-marker` part (`data-slot="carousel-marker"`, a change to every carousel's HTML). The carousel module moves to `runtime-src/carousel.ts` and is served as `/_cloudhal/carousel.4.js`, with `carousel.1`–`3` kept as aliases. It now also marks the current marker with `data-current` beside `aria-current="true"`. The server marks none current, since without the module the reader scrolls freely.
- **Static Slider fix (#413 P2d):** a Slider whose value is bound to no data showed its first value forever. The new `slider` module (`/_cloudhal/slider.1.js`, 296 bytes gzip) moves its output with the input and keeps `aria-valuetext` equal to the output. It loads only for such Sliders and for those with `valueText`, so surfaces with a static Slider gain one script tag.

`platform.css` styles the new parts by slot under `:where(.ch-surface, .ch-kit)`. Old theme copies gain only these rules, which match markup they never drew.
