# Checkbox

> A native checkbox with its label; ticked or not is written as true or false to the path checked is bound to.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To let the reader switch one option on or off.
- To include an extra in a result, like VAT or an add-on.

Not for: one of several options → RadioGroup or Toggle.

Read with the topics: `inputs`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤120 (required) | The text beside the box saying what ticking it means (e.g. Include VAT); it names the checkbox. |
| `checked` | true\|false (required) | Whether it is ticked; bind it ({path}) to a true or false in the data so results can use it. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |

## Children

None: it is a leaf.

## Example

```json
{"id":"checkbox","component":"Checkbox","props":{"label":"Include VAT","checked":{"path":"/vat"}}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `checkbox` | `label` |  |  |
| input | `checkbox-input` | `input` |  | :checked |

## Accessibility

A native checkbox inside its label element, so the label names it and clicking anywhere on it toggles it; Space ticks it.

## Without JavaScript

The box can be ticked, but nothing that depends on it changes; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use Checkbox for consent or terms: nothing is sent anywhere
- Don't use two Checkboxes for one either-or choice → Toggle or RadioGroup
