# Chart

> A bar, line, area or donut chart drawn as SVG on the server from rows in the surface's data, with its numbers in a table the reader can open.

Since catalog 1.0 · stable · content · extended tier

## When to use

- To show numbers as a bar, line, area or donut chart.
- To show change over time or parts of a whole.

Not for: exact values the reader looks up → Table; one headline number → Stat.

Read with the topics: `bindings`.

## Props

| Prop | Values | Description |
|---|---|---|
| `kind` | bar\|line\|area\|donut | bar (the default) compares categories, line or area shows change over time, donut parts of a whole (one series). |
| `title` | text, ≤120 (required) | The chart's heading and its drawing's accessible name; say what is measured (e.g. Readers per month). |
| `data` | list of text, ≤50 (required) | Bind it ({path}) to a list of objects in the surface's data, one per category (at most 50). |
| `x` | text, ≤60 (required) | The field of each row that names its category, shown along the axis (e.g. month). |
| `series` | list of { field: text, ≤60 (required); label: text, ≤60 }, ≤6 (required) | 1–6 number fields to draw, each with a label for the legend and the data table; donut uses only the first. |
| `unit` | text, ≤20 | A short unit shown after each value in tooltips, a donut's total and the data table, not on the axis (e.g. kg, %). |
| `stacked` | true\|false | Stacks bar or area series on one another to show their total; a line chart ignores it. |
| `height` | s\|m\|l | The drawing's height: s is short, m (the default) medium, l tall; it scales with the width. |
| `caption` | text, ≤300 | A note under the chart, such as where the numbers come from. |

## Children

None: it is a leaf.

## Example

```json
{"id":"chart","component":"Chart","props":{"kind":"bar","title":"Readers per month","data":{"path":"/months"},"x":"month","series":[{"field":"readers","label":"Readers"}]}}
```

## Parts and states

Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).

| Part | data-slot | Element | Role | States |
|---|---|---|---|---|
| root | `chart` | `figure` |  |  |
| title | `chart-title` | `figcaption` |  |  |
| body | `chart-body` | `div` |  |  |
| legend | `chart-legend` | `ul` |  |  |
| swatch | `chart-swatch` | `span` |  |  |
| svg | `chart-svg` | `svg` | img |  |
| grid | `chart-grid` | `line` |  |  |
| tick | `chart-tick` | `text` |  |  |
| total | `chart-total` | `text` |  |  |
| empty | `chart-empty` | `p` |  |  |
| data | `chart-data` | `details` |  | :open |
| caption | `chart-caption` | `p` |  |  |

## Accessibility

A figure whose figcaption is the title; the SVG is role img named by the title, every bar, point or slice has a title with its value, and a details element holds the same numbers as a table with row and column headers.

## Without JavaScript

Everything shows: the chart and its data table are drawn on the server; a live surface redraws it when its data changes only where scripts run.

## Don't

- Don't draw a chart for one or two numbers → Stat
- Don't use donut for more than six parts or more than one series
- Don't draw a chart from made-up numbers
