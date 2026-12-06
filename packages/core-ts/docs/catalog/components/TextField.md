# TextField

> A native one-line text, email, phone or web address input; what the reader types is written to the path value is bound to, and nothing is sent anywhere.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To let the reader type one line the surface uses.
- To personalise a preview with a name or email.

Not for: a number → NumberField; one of a few choices → Select or RadioGroup.

Also called: Input (written as TextField).

Read with the topics: `inputs`, `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The field's name, shown above it and read by screen readers (e.g. Your name). |
| `value` | text, ≤500 (required) | Bind it ({path}): what the reader types is written there; start the data at an empty string. |
| `placeholder` | text, ≤60 | A hint shown while the field is empty (e.g. Ada); never instead of the label. |
| `maxLength` | integer 1..500 | The most characters the reader can type (500 when left out). |
| `minLength` | integer 1..500 | The fewest characters a filled-in answer needs; the browser marks a shorter one. |
| `kind` | text\|email\|tel\|url | text (the default), email, tel or url: each gives phones its keyboard, and email and url let the browser check the format. |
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
{"id":"textfield","component":"TextField","props":{"label":"Your name","value":{"path":"/name"},"placeholder":"Ada"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `text-field` | `label` |  |  |
| label | `text-field-label` | `span` |  |  |
| input | `text-field-input` | `input` |  |  |
| help | `text-field-help` | `span` |  |  |
| error | `text-field-error` | `span` |  |  |

## Accessibility

A native text, email, tel or url input inside a label element, so the label names it; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.

## Without JavaScript

The field can be typed in, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use TextField to collect messages or sign-ups: nothing is sent anywhere
- Don't use TextField for several lines → TextArea
