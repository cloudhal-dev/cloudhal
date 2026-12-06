# RadioGroup

> Native radio buttons in a fieldset: one of 2–8 labelled options, its value written to the path value is bound to.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To let the reader pick one of a few labelled options.
- To choose a plan, level or size that changes a result.

Not for: more than 8 options → Select; short single words in a compact row → Toggle.

Read with the topics: `inputs`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The question, shown as the group's legend and read by screen readers (e.g. Activity). |
| `value` | text, ≤60 (required) | The chosen option's value; bind it ({path}) so choose, visible or calculate can read it. |
| `options` | list of { value: text, ≤60 (required); label: text, ≤60 (required) }, ≤8 (required) | The 2–8 choices: value is what is written to the data, label what the reader sees. |
| `variant` | list\|buttons | list (the default) stacks the options with their circles; buttons shows them as a row of segmented buttons. |
| `help` | text, ≤200 | A line under the options saying how to choose; screen readers read it with the group. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |

## Children

None: it is a leaf.

## Example

```json
{"id":"radiogroup","component":"RadioGroup","props":{"label":"Activity","value":{"path":"/activity"},"variant":"buttons","options":[{"value":"low","label":"Low"},{"value":"high","label":"High"}]}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `radio-group` | `fieldset` |  |  |
| label | `radio-group-label` | `legend` |  |  |
| options | `radio-group-options` | `span` |  |  |
| option | `radio-group-option` | `label` |  |  |
| input | `radio-group-input` | `input` |  | :checked |
| help | `radio-group-help` | `span` |  |  |

## Accessibility

A fieldset whose legend is the label, one native radio per option inside its own label; arrow keys move the choice. help is tied to the group with aria-describedby.

## Without JavaScript

The options can be chosen, but nothing that depends on the choice changes; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't fake a choice with Buttons or Text → RadioGroup or Toggle
- Don't use RadioGroup when several options can be on → CheckboxGroup
