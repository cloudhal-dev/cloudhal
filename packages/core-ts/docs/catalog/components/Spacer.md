# Spacer

> Empty vertical space of a set height.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To add extra vertical space between two parts.

Not for: even space between siblings → the parent's gap; around a section → Band spacing.

## Props

| Prop | Values | Description |
|---|---|---|
| `size` | none\|s\|m\|l\|xl | Height of the space: s, m (the default), l or xl. |

## Children

None: it is a leaf.

## Example

```json
{"id":"spacer","component":"Spacer","props":{"size":"l"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `spacer` | `div` |  |  |

## Accessibility

An empty div with aria-hidden.

## Without JavaScript

Fully static.

## Don't

- Don't stack Spacers to build a layout; set gap or spacing instead.
