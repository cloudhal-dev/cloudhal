# Drawer

> A modal panel with a title that slides in from an edge, opened like a Dialog.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To open a side panel for filters, a cart or settings.

Not for: short detail centred over the page → Dialog; a small panel by its Button → Popover.

Read with the topics: `overlays`.

## Props

| Prop | Values | Description |
|---|---|---|
| `title` | text, ≤120 (required) | The drawer's heading; it names the panel for screen readers. |
| `description` | text, ≤300 | One sentence under the title saying what the dialog is for; screen readers read it when it opens. |
| `placement` | start\|end\|bottom | The edge it slides in from: start, end (the default) or bottom. |
| `size` | s\|m\|l | How wide it opens: s, m or l; a bottom drawer is full width. |

## Children

Any components.

## Example

```json
{"id":"drawer","component":"Drawer","props":{"title":"Filters","placement":"end"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `drawer` | `dialog` |  | :open |
| head | `drawer-head` | `header` |  |  |
| title | `drawer-title` | `h2` |  |  |
| close | `drawer-close` | `button` |  |  |
| description | `drawer-description` | `p` |  |  |
| body | `drawer-body` | `div` |  |  |

## Accessibility

A Dialog's markup: a native modal <dialog> opened by the Button's Invoker Command, labelled by its title, focus moved in and returned, Escape or a click outside closes it. It slides in only where the site's motion and the reader's reduced-motion setting allow.

## Without JavaScript

Browsers with Invoker Commands open it without scripts; older ones cannot, and it has no fallback page.

## Don't

- Don't open it on load or on a timer
- Don't build the site's menu with it; navigation is chrome (set_chrome)
