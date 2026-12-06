---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

Reader forms' first fields, in local mode (RFC-0053 P6b, stage A; catalog 1.2, experimental).
- **TextArea.** Several lines the reader types, written to the path `value` is bound to with line breaks kept (`rows` 2–12, `maxLength` up to 5000, `help`, `invalid`, `error`). TextField's suggestions no longer point a "Textarea" at it.
- **DateField.** A native date input whose day is written as `YYYY-MM-DD`, for `daysBetween` and `age`. `min` and `max` are days too, checked by the new `date` prop format (`isDay`).
- **Fieldset.** A native fieldset whose legend is its label, with an optional help line, around related fields.
- Both fields set `traits.formControl` (`FORM_CONTROLS`), which stage B's form checks will read. The new `forms` prompt topic (204 tokens) holds their rules. The platform CSS styles them by `data-slot` only, so older theme copies gain these rules and nothing they draw changes.
