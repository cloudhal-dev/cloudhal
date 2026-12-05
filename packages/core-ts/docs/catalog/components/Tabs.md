# Tabs

> Panels shown one at a time: each TabPanel child is a tab named by its label.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To show one of several panels at a time.
- To split related content into labelled views.

Not for: questions the reader opens one by one, like an FAQ → Accordion; a choice that changes computed values → Toggle.

## Props

| Prop | Values | Description |
|---|---|---|
| `label` | text, ≤60 | What the tabs choose between, read by screen readers (e.g. Plans). |

## Children

Only [TabPanel](TabPanel.md).

## Example

```json
{"id":"tabs","component":"Tabs","props":{}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `tabs` | `div` |  |  |
| radio | `tabs-radio` | `input` |  | :checked |
| tab | `tabs-tab` | `label` |  |  |
| panels | `tabs-panels` | `div` |  |  |

In markup 2 (a theme's `markup: 2`), these parts differ:

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `tabs` | `div` |  | data-orientation |
| list | `tabs-list` | `div` | tablist |  |
| tab | `tabs-tab` | `button` | tab | data-selected |
| radio | – | removed | | |
| panels | – | removed | | |

## Accessibility

Markup 2: the APG tabs pattern, a tablist named by label with one button (role tab) per panel controlling its tabpanel; the tabs module adds arrow keys (swapped right to left), Home and End, and find-in-page selects a hidden panel's tab. Markup 1: one native radio per panel with a label element as its tab; arrow keys move between tabs.

## Without JavaScript

Markup 1 needs no scripts: CSS shows the checked tab's panel (past 24 panels every panel shows). Markup 2 without scripting hides the tablist and shows every panel under its own label.

## Don't

- Don't hide things people compare side by side in tabs → Table or Columns
- Don't use Tabs for site navigation: that is chrome (set_chrome)
