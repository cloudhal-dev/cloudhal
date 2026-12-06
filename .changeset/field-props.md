---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/api": patch
---

Every field takes the props reader forms need (RFC-0053 P6c, stage A; catalog 1.2).
- **`name`, `required`, `autocomplete`.** TextField, TextArea, NumberField, DateField, Select, RadioGroup, Checkbox, CheckboxGroup and Switch all take:
  - `name`: lowercase letters, digits and `_`, at most 32 characters. `website` is reserved. It is not drawn until stage B's Form.
  - `required`: the native attribute. The browser marks an empty field once the reader has been in it (`:user-invalid`), and screen readers say "required". A CheckboxGroup's `required` draws nothing yet.
  - `autocomplete`: on the fields whose control takes the attribute (TextField, TextArea, NumberField, DateField, Select), from a closed list of 18 tokens with no password, card, one-time-code or username token.

  All nine fields are now `FORM_CONTROLS`.
- **TextField** `kind` adds `tel` and `url`. TextField and TextArea take `minLength`.
- **Closed by tests.** A test lists the input types each renderer can emit; none can be password, file or hidden. The compat gate fails if the catalog or the golden file grows a regex, validator, action, endpoint or URL prop, or a `format: "regex"`.
- **Build eval.** A new `age` brief, and the design pass fills an empty DateField with a sample day.
