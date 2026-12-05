# Disclosure

> A native details element: a summary line that opens to show its children.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To hide extra detail behind a line the reader opens.
- To answer one question the reader opens.

Not for: several questions together → Accordion of Disclosures; content in a layer opened by a Button → Popover or Dialog.

Also called: Collapsible (written as Disclosure).

## Props

| Prop | Values | Description |
|---|---|---|
| `summary` | text, ≤200 (required) | The line the reader clicks to open it, such as a question; it stays visible when closed. |
| `open` | true\|false | Starts open when true; the reader can still close it. |

## Children

Any components.

## Example

```json
{"id":"disclosure","component":"Disclosure","props":{"summary":"Can I cancel any time?"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `disclosure` | `details` |  | :open |
| summary | `disclosure-summary` | `summary` |  |  |
| body | `disclosure-body` | `div` |  |  |

## Accessibility

A native details and summary: the summary is focusable, toggled with Enter or Space, and announced as expanded or collapsed.

## Without JavaScript

Works fully without scripts.

## Don't

- Don't keep the only copy of key information in a closed Disclosure
