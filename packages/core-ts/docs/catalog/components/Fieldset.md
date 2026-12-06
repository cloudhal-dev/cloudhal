# Fieldset

> A native fieldset whose legend is the label; the fields inside are announced with the group's name.

Since catalog 1.2 · experimental · layout · extended tier

## When to use

- To group related fields under one name, such as an address.

Not for: one set of choices → RadioGroup (already a group); a visual box → Card.

Also called: FieldGroup (written as Fieldset).

Read with the topics: `forms`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤80 (required) | The group's name, shown as its legend and read before each field in it (e.g. Delivery address). |
| `help` | text, ≤200 | A line under the legend saying what the group is for; screen readers read it with the group. |

## Children

Any components.

## Example

```json
{"id":"fieldset","component":"Fieldset","props":{"label":"Trip"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `fieldset` | `fieldset` |  |  |
| label | `fieldset-label` | `legend` |  |  |
| help | `fieldset-help` | `span` |  |  |
| content | `fieldset-content` | `div` |  |  |

## Accessibility

A native fieldset named by its legend, which screen readers read when focus enters a field inside; help is tied to it with aria-describedby.

## Without JavaScript

Fully static.

## Don't

- Don't wrap a single field in a Fieldset: the field's label is enough
- Don't nest Fieldsets more than one deep
