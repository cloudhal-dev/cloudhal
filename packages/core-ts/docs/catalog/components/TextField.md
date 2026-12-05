# TextField

> A native one-line text or email input; what the reader types is written to the path value is bound to, and nothing is sent anywhere.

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
| `kind` | text\|email | text (the default) or email: email gives phones the email keyboard and lets the browser check the format. |
| `help` | text, ≤200 | A line under the field saying what to enter; screen readers read it with the field. |
| `invalid` | true\|false | True marks the field invalid and shows error; bind it to a check so it follows the reader's input. |
| `error` | text, ≤200 | What to fix, shown under the field while it is invalid (bind invalid to a check); screen readers read it with the field. |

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

A native text or email input inside a label element, so the label names it; help and error are tied to it with aria-describedby, and invalid sets aria-invalid.

## Without JavaScript

The field can be typed in, but nothing that uses it updates; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use TextField to collect messages or sign-ups: nothing is sent anywhere
- Don't use TextField for several lines: it holds one line of at most 500 characters
