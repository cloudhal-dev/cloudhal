# NumberField

> A native number input; what the reader types is written to the path value is bound to, and nothing is sent anywhere.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To let the reader type a number for a calculation.
- To enter an amount, weight, price or count.

Not for: one of a few fixed values → Toggle or RadioGroup; a rough number in a range → Slider.

Read with the topics: `inputs`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The field's name, shown above it and read by screen readers (e.g. Weight). |
| `value` | number (required) | Bind it ({path}): what the reader types is written there. Start the data at an empty string for a blank field. |
| `min` | number | The lowest number allowed; the field's arrows stop there. |
| `max` | number | The highest number allowed; the field's arrows stop there. |
| `step` | number 0.. | How much the arrows change the number; when left out any decimal is allowed. |
| `unit` | text, ≤20 | A short unit shown after the field (e.g. kg, %); it is not part of the value. |
| `placeholder` | text, ≤60 | A hint shown while the field is empty (e.g. 70); never instead of the label. |
| `help` | text, ≤200 | A line under the field saying what to enter; screen readers read it with the field. |
| `invalid` | true\|false | True marks the field invalid and shows error; bind it to a check so it follows the reader's input. |
| `error` | text, ≤200 | What to fix, shown under the field while it is invalid (bind invalid to a check); screen readers read it with the field. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |
| `autocomplete` | off\|name\|given-name\|family-name\|email\|tel\|organization\|organization-title\|street-address\|address-line1\|address-line2\|address-level1\|address-level2\|postal-code\|country-name\|url\|bday\|language | What the browser may fill in from what it knows (e.g. email, given-name, postal-code, bday); off for none. |

## Children

None: it is a leaf.

## Example

```json
{"id":"numberfield","component":"NumberField","props":{"label":"Weight","value":{"path":"/weight"},"min":30,"max":250,"unit":"kg"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `number-field` | `label` |  |  |
| label | `number-field-label` | `span` |  |  |
| wrap | `number-field-wrap` | `span` |  |  |
| input | `number-field-input` | `input` |  |  |
| unit | `number-field-unit` | `span` |  |  |
| help | `number-field-help` | `span` |  |  |
| error | `number-field-error` | `span` |  |  |

## Accessibility

A native number input inside a label element, so the label names it (decimal keypad on phones); help and error are tied to it with aria-describedby, and invalid sets aria-invalid.

## Without JavaScript

The field can be typed in, but no result is computed; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't put the unit in the label; use unit
- Don't start a blank field at 0; start its data at an empty string
