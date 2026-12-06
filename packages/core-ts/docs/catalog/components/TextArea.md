# TextArea

> A native multi-line text box; what the reader types (line breaks kept) is written to the path value is bound to, and nothing is sent anywhere.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To let the reader type a few lines the surface uses.
- To preview a longer text, such as a bio or a note.

Not for: one line → TextField; a number → NumberField.

Read with the topics: `inputs`, `forms`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The field's name, shown above it and read by screen readers (e.g. Your notes). |
| `value` | text, ≤5000 (required) | Bind it ({path}): what the reader types is written there, line breaks kept; start the data at an empty string. |
| `placeholder` | text, ≤120 | A hint shown while the field is empty; never instead of the label. |
| `rows` | integer 2..12 | How many lines tall it starts (4 when left out); the reader can make it taller. |
| `maxLength` | integer 1..5000 | The most characters the reader can type (5000 when left out). |
| `minLength` | integer 1..5000 | The fewest characters a filled-in answer needs; the browser marks a shorter one. |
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
{"id":"textarea","component":"TextArea","props":{"label":"Your notes","value":{"path":"/notes"},"rows":4}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `text-area` | `label` |  |  |
| label | `text-area-label` | `span` |  |  |
| input | `text-area-input` | `textarea` |  |  |
| help | `text-area-help` | `span` |  |  |
| error | `text-area-error` | `span` |  |  |

## Accessibility

A native textarea inside a label element, so the label names it; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.

## Without JavaScript

The box can be typed in, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use TextArea to collect messages: nothing is sent anywhere until a Form exists
- Don't use TextArea for one line, such as a name → TextField
