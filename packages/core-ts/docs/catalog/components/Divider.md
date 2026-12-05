# Divider

> A thin horizontal line between two parts.

Since catalog 1.0 · stable · layout · core tier

## When to use

- To separate two parts with a thin line.

Not for: space without a line → Spacer.

Also called: Separator (written as Divider).

## Props

| Prop | Values | Description |
|---|---|---|
| `decorative` | true\|false | Only a visual break, not a change of topic: screen readers skip it (role none). |

## Children

None: it is a leaf.

## Example

```json
{"id":"divider","component":"Divider","props":{}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `divider` | `hr` |  |  |

## Accessibility

An hr, a separator to screen readers; decorative sets role none so they skip it.

## Without JavaScript

Fully static.
