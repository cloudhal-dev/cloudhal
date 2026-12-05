/** Data primitives (RFC-0022 §3–§4): Chart, drawn as SVG on the server, and Table. */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

// RFC-0022 §3: a chart drawn as SVG on the server, with its numbers as a table.
export const CHART = definePrimitive({
  name: "Chart",
  title: { en: "Chart", tr: "Grafik" },
  description: {
    en: "Bar, line, area or donut chart of rows in the surface's data: data {path} to a list of objects, x the category field, series the number fields.",
    tr: "Yüzey verisindeki satırların çubuk, çizgi, alan veya halka grafiği.",
  },
  category: "content",
  props: schema(
    {
      kind: { type: "string", enum: ["bar", "line", "area", "donut"] },
      title: label(120),
      data: { type: "array", items: { type: "string" }, maxItems: 50 },
      x: { type: "string", minLength: 1, maxLength: 60 },
      series: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field"],
          properties: {
            field: { type: "string", minLength: 1, maxLength: 60 },
            label: { type: "string", maxLength: 60 },
          },
        },
      },
      unit: { type: "string", maxLength: 20 },
      stacked: { type: "boolean" },
      height: { type: "string", enum: ["s", "m", "l"] },
      caption: { type: "string", maxLength: 300 },
    },
    ["title", "data", "x", "series"],
  ),
  children: "none",
  example: {
    props: {
      kind: "bar",
      title: "Readers per month",
      data: { path: "/months" },
      x: "month",
      series: [{ field: "readers", label: "Readers" }],
    },
  },
  since: "1.0",
  stability: "stable",
  slot: "chart",
  parts: {
    root: { tag: "figure", legacyClass: "ch-chart" },
    title: { tag: "figcaption", legacyClass: "ch-chart__title" },
    body: { tag: "div", legacyClass: "ch-chart__body" },
    legend: { tag: "ul", legacyClass: "ch-chart__legend" },
    swatch: { tag: "span", legacyClass: "ch-chart__swatch" },
    svg: { tag: "svg", role: "img", legacyClass: "ch-chart__svg" },
    grid: { tag: "line", legacyClass: "ch-chart__grid" },
    tick: { tag: "text", legacyClass: "ch-chart__tick" },
    total: { tag: "text", legacyClass: "ch-chart__total" },
    empty: { tag: "p", legacyClass: "ch-chart__empty" },
    // The numbers as a table, closed until the reader opens it.
    data: { tag: "details", legacyClass: "ch-chart__data", native: ["open"] },
    caption: { tag: "p", legacyClass: "ch-chart__caption" },
  },
});

// RFC-0022 §4: a real table; rows stack into cards on small screens.
export const TABLE = definePrimitive({
  name: "Table",
  title: { en: "Table", tr: "Tablo" },
  description: {
    en: "Rows of the surface's data as a table: rows {path} to a list of objects, columns the fields to show. On phones each row becomes a card; hideOnPhone keeps a column out of it.",
    tr: "Yüzey verisindeki satırlar tablo olarak; telefonda her satır bir karta dönüşür, hideOnPhone bir sütunu karttan çıkarır.",
  },
  category: "content",
  props: schema(
    {
      caption: label(160),
      rows: { type: "array", items: { type: "string" }, maxItems: 50 },
      columns: {
        type: "array",
        minItems: 1,
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["field", "label"],
          properties: {
            field: { type: "string", minLength: 1, maxLength: 60 },
            label: { type: "string", minLength: 1, maxLength: 60 },
            align: { type: "string", enum: ["start", "end"] },
            format: { type: "string", enum: ["text", "number", "currency", "percent", "date"] },
            currency: { type: "string", pattern: "^[A-Z]{3}$" },
            digits: { type: "integer", minimum: 0, maximum: 6 },
            // Left out of the phone card (the first column always shows: it names the row).
            hideOnPhone: { type: "boolean" },
          },
        },
      },
      highlight: {
        type: "object",
        additionalProperties: false,
        required: ["field", "equals"],
        properties: {
          field: { type: "string", minLength: 1, maxLength: 60 },
          equals: { type: "string", maxLength: 120 },
        },
      },
      striped: { type: "boolean" },
    },
    ["caption", "rows", "columns"],
  ),
  children: "none",
  example: {
    props: {
      caption: "Plans compared",
      rows: { path: "/plans" },
      columns: [
        { field: "name", label: "Plan" },
        { field: "price", label: "Price", align: "end", format: "currency", currency: "USD" },
      ],
      highlight: { field: "name", equals: "Pro" },
    },
  },
  since: "1.0",
  stability: "stable",
  slot: "table",
  parts: {
    // The scroll wrapper; the table itself is the `table` part.
    root: { tag: "div", legacyClass: "ch-table-wrap" },
    table: { tag: "table", legacyClass: "ch-table" },
  },
});
