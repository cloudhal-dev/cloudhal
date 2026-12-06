# DateField

> A native date input (the browser's own picker); the chosen day is written as YYYY-MM-DD to the path value is bound to, for daysBetween and age.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To let the reader pick a day the surface computes with.
- To count days or an age from a chosen date.

Not for: a time or a month alone: not yet; a year alone → NumberField.

Also called: DateInput, DatePicker (written as DateField).

Read with the topics: `inputs`, `forms`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The field's name, shown above it and read by screen readers (e.g. Date of birth). |
| `value` | text, ≤10 (required) | Bind it ({path}): the chosen day is written there as YYYY-MM-DD ("" until one is chosen); start the data at an empty string or a day. |
| `min` | date, ≤10 | The earliest day the reader may pick, as YYYY-MM-DD. |
| `max` | date, ≤10 | The latest day the reader may pick, as YYYY-MM-DD. |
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
{"id":"datefield","component":"DateField","props":{"label":"Date of birth","value":{"path":"/born"},"max":"2026-12-31"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `date-field` | `label` |  |  |
| label | `date-field-label` | `span` |  |  |
| input | `date-field-input` | `input` |  |  |
| help | `date-field-help` | `span` |  |  |
| error | `date-field-error` | `span` |  |  |

## Accessibility

A native date input inside a label element, so the label names it and the browser's picker is keyboard-operable; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.

## Without JavaScript

The day can be picked, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't ask for a date with a TextField: DateField gives every reader the native picker
- Don't write today's date into the data: daysBetween and age use the reader's today when to is left out
