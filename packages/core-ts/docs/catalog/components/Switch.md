# Switch

> A native checkbox drawn as a switch (role switch); on or off is written as true or false to the path checked is bound to.

Since catalog 1.2 · experimental · interactive · extended tier

## When to use

- To turn one option on or off in a tool.

Not for: one of several options → Toggle or RadioGroup; a ticked extra in a list → Checkbox.

Read with the topics: `inputs`, `calculators`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤120 (required) | What the switch turns on (e.g. Show prices with VAT); it names the switch. |
| `checked` | true\|false (required) | Whether it is on; bind it ({path}) to a true or false in the data so results can use it. |
| `help` | text, ≤200 | A line under the switch saying what changes; screen readers read it with the switch. |
| `name` | text | The field's key when a Form sends it (lowercase letters, digits and _; not website); unique within a form. |
| `required` | true\|false | True when the reader must fill it; the browser marks it and screen readers say required. |

## Children

None: it is a leaf.

## Example

```json
{"id":"switch","component":"Switch","props":{"label":"Show yearly prices","checked":{"path":"/yearly"}}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `switch` | `label` |  |  |
| control | `switch-control` | `input` | switch | :checked |
| label | `switch-label` | `span` |  |  |
| help | `switch-help` | `span` |  |  |

## Accessibility

A native checkbox with role switch inside its label, named by the label alone and described by help; Space turns it on or off and screen readers say on or off.

## Without JavaScript

The switch can be flipped, but nothing that depends on it changes; the surface shows a note that the tool needs JavaScript.

## Don't

- Don't use Switch to pick one of several options → Toggle or RadioGroup
- Don't use Switch for consent or terms: nothing is sent anywhere
