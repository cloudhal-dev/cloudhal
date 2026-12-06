# Select

> A native drop-down list: the reader picks one of up to 50 options, written to the path value is bound to.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To pick one from a long list of options.
- To choose a size, country or plan without taking space.

Not for: 2–8 options the reader should see at once → RadioGroup or Toggle.

Read with the topics: `inputs`, `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The field's name, shown above the list and read by screen readers (e.g. Team size). |
| `options` | list of text, ≤80, ≤50 (required) | The choices (1–50), in order; the chosen one is written to value as it is. |
| `value` | text, ≤80 (required) | The chosen option; bind it ({path}). Start it at one of options, or at an empty string with a placeholder. |
| `placeholder` | text, ≤60 | A first, unselectable line (e.g. Choose a size), shown while value is none of the options. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |
| `autocomplete` | off\|name\|given-name\|family-name\|email\|tel\|organization\|organization-title\|street-address\|address-line1\|address-line2\|address-level1\|address-level2\|postal-code\|country-name\|url\|bday\|language | What the browser may fill in from what it knows (e.g. email, given-name, postal-code, bday); off for none. |

## Children

None: it is a leaf.

## Example

```json
{"id":"select","component":"Select","props":{"label":"Team size","options":["1–5","6–20","21+"],"value":"1–5"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `select` | `label` |  |  |
| label | `select-label` | `span` |  |  |
| select | `select-select` | `select` |  |  |
| placeholder | `select-placeholder` | `option` |  |  |

## Accessibility

A native select inside a label element, so the label names it; the browser's own keyboard and screen-reader support apply. placeholder is a first disabled option.

## Without JavaScript

The list opens and shows the starting value, but nothing that depends on the choice changes.

## Don't

- Don't use Select for two to four options → Toggle or RadioGroup
- Don't add a 'Choose…' option to options; use placeholder
