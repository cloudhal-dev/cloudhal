# CheckboxGroup

> Native checkboxes in a fieldset: any of 2–12 labelled options, the ticked values written as a list to the path value is bound to.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To let the reader tick any of a few labelled options.
- To pick extras or interests that change a result.

Not for: exactly one option → RadioGroup; one yes/no → Checkbox.

Read with the topics: `inputs`, `forms`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The question, shown as the group's legend and read by screen readers (e.g. Toppings). |
| `value` | list of text, ≤60, ≤12 (required) | The ticked options' values, in the options' order; bind it ({path}) to a list in the data, [] for none, so length or visible can read it. |
| `options` | list of { value: text, ≤60 (required); label: text, ≤80 (required) }, ≤12 (required) | The 2–12 options: value is what a ticked box writes (unique), label what the reader sees. |
| `minItems` | integer 0..12 | The fewest boxes the reader should tick; bind invalid to a check on length to say so. |
| `maxItems` | integer 0..12 | The most boxes the reader may tick; once that many are ticked, the others are disabled. |
| `help` | text, ≤200 | A line under the options saying how to choose (e.g. Pick up to three); screen readers read it with the group. |
| `invalid` | true\|false | True marks the field invalid and shows error; bind it to a check so it follows the reader's input. |
| `error` | text, ≤200 | What to fix, shown under the field while it is invalid (bind invalid to a check); screen readers read it with the field. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |

## Children

None: it is a leaf.

## Example

```json
{"id":"checkboxgroup","component":"CheckboxGroup","props":{"label":"Toppings","value":{"path":"/toppings"},"options":[{"value":"cheese","label":"Cheese"},{"value":"olives","label":"Olives"},{"value":"basil","label":"Basil"}],"maxItems":2}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `checkbox-group` | `fieldset` |  |  |
| label | `checkbox-group-label` | `legend` |  |  |
| options | `checkbox-group-options` | `span` |  |  |
| option | `checkbox-group-option` | `label` |  |  |
| input | `checkbox-group-input` | `input` |  | :checked |
| help | `checkbox-group-help` | `span` |  |  |
| error | `checkbox-group-error` | `span` |  |  |

## Accessibility

A fieldset whose legend is the label, one native checkbox per option inside its own label; help and error are tied to the group with aria-describedby, and invalid sets aria-invalid. Boxes past maxItems are disabled, never hidden.

## Without JavaScript

The boxes can be ticked, but nothing that depends on them changes and maxItems is not enforced; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use several Checkboxes for one question → CheckboxGroup
- Don't use CheckboxGroup when only one option can be on → RadioGroup
