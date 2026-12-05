# Accordion

> A group of Disclosures, each a summary the reader opens; exclusive keeps one open at a time.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To group questions the reader opens one by one, like an FAQ.
- To stack sections of detail the reader expands.

Not for: a single expandable part → Disclosure on its own; views of the same thing → Tabs.

## Props

| Prop | Values | Description |
|---|---|---|
| `exclusive` | true\|false | Only one Disclosure open at a time: opening one closes the others (the browser's own, no JavaScript). |

## Children

Only [Disclosure](Disclosure.md).

## Example

```json
{"id":"accordion","component":"Accordion","props":{}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `accordion` | `div` |  |  |

## Accessibility

A plain group around native details elements: each summary is exposed as an expandable button, toggled with Enter or Space. exclusive gives the details one shared name, the browser's own exclusive accordion.

## Without JavaScript

Works fully without scripts; in browsers without exclusive details, exclusive ones open independently.

## Don't

- Don't hide a page's main content in an Accordion
- Don't put anything but Disclosures in it
