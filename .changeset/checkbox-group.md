---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

CheckboxGroup, in local mode (RFC-0053 P6b-2, stage A; catalog 1.2, experimental).
- **CheckboxGroup.** A fieldset of 2–12 native checkboxes under a legend. The values of the ticked options are written as a list to the path `value` is bound to, in the options' order. Props: `minItems`, `maxItems`, `help`, `invalid` and `error`. Once `maxItems` boxes are ticked, the others are disabled. A check refuses repeated option values and counts that don't fit (`minItems` ≤ `maxItems` ≤ the number of options).
- **`surface.15.js`** (`surface.14.js` stays an alias) ticks each box from the bound list and writes the list when the reader ticks one.
- The field is a `FORM_CONTROLS` member, the `forms` and `inputs` prompt topics name it, and the platform CSS styles it by `data-slot` only.
