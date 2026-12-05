---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

`Switch` in catalog 1.2 (RFC-0055 P5e), `experimental`, in local mode: `label`, `checked` (bound with `{path}`) and `help`.
- A native checkbox with `role="switch"` inside its label (`label[data-slot=switch]` > `input[data-slot=switch-control]` and `span[data-slot=switch-label]`), named by the label alone and described by its help; Space turns it on or off and screen readers say on or off. With scripts off it can still be flipped, and the surface shows its JavaScript note, as for Checkbox.
- It is a local input (`traits.input.model: "checked"`), so the interaction runtime writes it like a Checkbox; no new runtime bytes.
- The thumb is drawn by CSS on the input and moves with a logical inset, so it mirrors right to left; on and off follow `:checked` (the browser's state, so no `data-checked` copy), with a forced-colors style and motion only for readers who allow it.
- `Switch` is not `Toggle` (a choice among a few options): no alias, suggestion or repair maps one to the other. Checkbox no longer lists `Switch` as a name it stands in for, and Toggle's docs point single on/off choices at Switch or Checkbox.
- Form mode (`name`, `required`) comes with RFC-0053's fields.
