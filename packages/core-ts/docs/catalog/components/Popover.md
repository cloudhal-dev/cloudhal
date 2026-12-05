# Popover

> A small non-modal panel that opens beside the Button that opens it.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To show a small panel by its Button: a definition, a menu.

Not for: a one-line hint on a Button or Link → Tooltip; a form or long content → Dialog.

Read with the topics: `overlays`.

## Props

| Prop | Values | Description |
|---|---|---|
| `placement` | bottom\|top\|start\|end | Where it opens beside its Button: bottom (the default), top, start or end. |
| `width` | s\|m\|l | How wide the panel is: s, m or l. |

## Children

Any components.

## Example

```json
{"id":"popover","component":"Popover","props":{"placement":"bottom","width":"m"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `popover` | `div` |  | :popover-open |

## Accessibility

A native popover="auto" opened by the Button's popovertarget; Escape or a click elsewhere closes it, and it sits after its Button in reading order. The overlay module keeps aria-expanded on the Button and places it beside the Button where CSS anchor positioning is missing (start and end follow the reading direction).

## Without JavaScript

popovertarget is native, so it opens and closes without scripts; without anchor positioning it may show away from its Button.

## Don't

- Don't build site navigation with it; menus are chrome (set_chrome)
