# TabPanel

> One panel of a Tabs; its label is the tab's text and the panel's name.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To hold one labelled view inside Tabs.

Not for: content outside Tabs → Stack.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤60 (required) | The tab's text and the panel's name; one or two words (e.g. Monthly). |

## Children

Any components.

## Example

```json
{"id":"tabpanel","component":"TabPanel","props":{"label":"Monthly"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `tabs-panel` | `div` | group |  |

In markup 2 (a theme's `markup: 2`), these parts differ:

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `tabs-panel` | `div` | tabpanel | data-selected |
| label | `tabs-panel-label` | `p` |  |  |

## Accessibility

Markup 2: a tabpanel labelled by its tab (aria-labelledby); the selected one is a tab stop, the others are hidden until found. Markup 1: a group named by its label.

## Without JavaScript

As its Tabs: in markup 2 without scripting it shows with its label above it.

## Don't

- Don't put a TabPanel anywhere but directly inside Tabs
