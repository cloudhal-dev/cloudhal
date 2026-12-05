# Step

> One step of a scroll story: the text read while the Scrolly's first child stays in view.

Since catalog 1.0 · stable · interactive · extended tier

## When to use

- To write one beat of a scroll story, inside a Scrolly.

Not for: numbered instructions read as a list → List.

Read with the topics: `motion`.

## Props

None.

## Children

Any components.

## Example

```json
{"id":"step","component":"Step","props":{}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `step` | `div` |  |  |

## Accessibility

A div in reading order, at least 70 % of the screen tall (55 % on phones) so one step is read at a time; the step being read gets a brand rule on its start edge, which is not announced.

## Without JavaScript

Every Step shows, one after another, at full height.
