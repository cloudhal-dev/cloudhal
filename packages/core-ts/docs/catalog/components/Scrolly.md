# Scrolly

> A scroll story: its first child stays in view while 2–12 Step children scroll past, and the step being read goes to the `step` binding.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To tell a story in steps beside a visual that stays in view.
- To change a chart as the reader scrolls.

Not for: points the reader scans at once → Grid of Cards; slides the reader pages through → Carousel.

Read with the topics: `motion`, `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `step` | { path: text (required) } (required) | The data path the step being read (1, 2, …) is written to; put the starting step in the data. |
| `side` | start\|end | Which side the visual stays on: start (before the steps) or end (after them). |
| `ratio` | 1-1\|2-1\|1-2 | Widths of the start and end columns: 1-1 equal, 2-1 start column wider, 1-2 end column wider. |

## Children

Any components.

## Example

```json
{"id":"scrolly","component":"Scrolly","props":{"step":{"path":"/step"},"side":"start","ratio":"1-1"}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `scrolly` | `div` |  |  |

## Accessibility

Plain divs in reading order: the first child is sticky beside the Steps (above them on phones). The motion module writes the step crossing the middle of the screen to `step` at every motion level (it is content, not movement) and marks it with a brand rule; the reader just scrolls, nothing takes focus.

## Without JavaScript

The visual and every Step, all readable one after another; `step` keeps its starting value from the data, so the visual shows that step.

## Don't

- Don't put text people must read only in the sticky first child
- Don't use more than 12 Steps
