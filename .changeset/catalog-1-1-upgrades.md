---
"@cloudhal/core-ts": minor
---

Catalog 1.1's other P3 upgrades (RFC-0052 §6, #413 P3b), all optional and additive, so `node scripts/catalog-compat.ts --check` still calls catalog 1.1 a minor change. New props: Accordion `exclusive`, Divider `decorative`, Dialog and Drawer `description`, Select `placeholder`, Slider `valueText` (bindable), and TextField and NumberField `error`. New parts: `dialog-description`, `drawer-description`, `select-placeholder`, `text-field-error` and `number-field-error` (the field helper, beside each field's `help`), and the Carousel's `marker` with the `current` state. Button's root declares the `pending` state and the kit word `sending` (`strings`), for RFC-0053's form module. The golden file's `runtime` section moves the carousel module to `/_cloudhal/carousel.4.js` (earlier names kept as aliases) and adds the `slider` module, which binds `slider-control` and `slider-value`.
