# Toggle

> A row of 2–8 short options, one chosen, written to the path value is bound to.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To switch between a few short options, like monthly or yearly.
- To drive what a surface shows from one choice.

Not for: options that need longer labels or a list look → RadioGroup; more than 8 → Select.

Also called: SegmentedControl (written as Toggle).

Read with the topics: `inputs`, `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 | The group's name, shown above the options and read by screen readers (e.g. Billing). Without it the options have no name. |
| `options` | list of text, ≤60, ≤8 (required) | The 2–8 choices, in order, as short words; the chosen one is written to value as it is. |
| `value` | text, ≤60 (required) | The chosen option, one of options; bind it ({path}) so visible, choose or calculate can read the choice. |

## Children

None: it is a leaf.

## Example

```json
{"id":"toggle","component":"Toggle","props":{"label":"Billing","options":["monthly","yearly"],"value":"monthly"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `toggle` | `fieldset` |  |  |
| label | `toggle-label` | `legend` |  |  |
| group | `toggle-group` | `div` |  |  |
| option | `toggle-option` | `label` |  |  |
| input | `toggle-input` | `input` |  | :checked |

## Accessibility

Native radios: a fieldset whose legend is the label, one radio per option (visually hidden, its text styled as the button); arrow keys move the choice. Without a label the radios sit in a plain unnamed group.

## Without JavaScript

The options show with the starting value chosen and can be clicked, but nothing that depends on the choice changes.

## Don't

- Don't use Toggle for a single on/off choice → Switch or Checkbox
- Don't fake a Toggle with Buttons or Text
