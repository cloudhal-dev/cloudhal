# Stepper

> The steps of one Form: each Fieldset child is a step named by its label; the reader goes forward once a step's fields are filled in, and sends on the last.

Since catalog 1.2 · experimental · layout · extended tier

## When to use

- To split a long form into a few steps, one at a time.

Not for: panels of content to switch between → Tabs; a short form → its fields in a Fieldset or two.

Also called: FormSteps, Wizard (written as Stepper).

Read with the topics: `forms`.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤60 | What the steps lead to, read by screen readers with the list of steps (e.g. Booking steps). |

## Children

Only [Fieldset](Fieldset.md).

## Example

```json
{"id":"stepper","component":"Stepper","props":{"label":"Booking steps"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `stepper` | `div` |  |  |
| steps | `stepper-steps` | `ol` |  |  |
| step | `stepper-step` | `li` |  | data-current, data-complete |
| status | `stepper-status` | `p` | status |  |
| content | `stepper-content` | `div` |  |  |
| nav | `stepper-nav` | `div` |  |  |
| back | `stepper-back` | `button` |  |  |
| next | `stepper-next` | `button` |  |  |

## Accessibility

The steps are an ordered list named by label with the current step marked aria-current=step; a status line says which step of how many is shown; Back and Next are native buttons, and a step with a field the site sends back as invalid is shown and the field focused.

## Without JavaScript

Every step shows, one Fieldset under the other, and the Form posts as usual; the list of steps and the Back and Next buttons are hidden.

## Don't

- Don't use a Stepper outside a Form, or two in one Form
- Don't split a form of a few fields into steps: one page reads faster
- Don't use a Stepper in a newsletter Form: it has at most four fields
