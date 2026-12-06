/** Data primitives (RFC-0022 §3–§4): charts drawn as SVG and real tables. */
import { chartInner } from "../../chart.ts";
import { kitWord } from "../../kit-words.ts";
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { isBinding, json, str } from "../markup.ts";
import { type Cell, type DrawnRow, sortsByNumber, tableRows } from "./table-cells.ts";

/**
 * RFC-0022 §3: drawn here as SVG; a live surface redraws it when its data changes. The body's
 * inside is `chartInner`, whose bytes are also the served `chart.1.js`: its parts get their slots
 * with a new module version (RFC-0052 P2), not here.
 */
export const chartHtml = defineRenderer(specOf("Chart"), (node, ctx) => {
  const p = node.props;
  const locale = ctx.media?.locale ?? "en";
  const dataLabel = kitWord(locale, "chartData");
  const live =
    node.live && node.raw
      ? ` data-ch-chart="${json(node.raw)}" data-ch-label="${escapeHtml(dataLabel)}"`
      : "";
  const rows = Array.isArray(p.data) ? p.data : [];
  const caption = str(p.caption);
  return `<figure${ctx.part("root", `${live}${rows.length === 0 ? " data-ch-chart-empty" : ""}`)}><figcaption${ctx.part("title")}>${escapeHtml(str(p.title))}</figcaption><div${ctx.part("body")}>${chartInner(p, locale, { data: dataLabel })}</div>${caption ? `<p${ctx.part("caption")}>${escapeHtml(caption)}</p>` : ""}</figure>`;
});

const isRow = (r: unknown): r is Record<string, unknown> =>
  typeof r === "object" && r !== null && !Array.isArray(r);

const cellHtml = (cell: Cell) =>
  `<td${cell.attrs.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join("")}>${escapeHtml(cell.text)}</td>`;

/** A Table's `<tbody>` rows as HTML, from `tableRows` (table.<n>.js draws the same as nodes). */
const rowsHtml = (rows: readonly DrawnRow[]) =>
  rows
    .map(
      (r) => `<tr${r.marked ? ' data-highlight="yes"' : ""}>${r.cells.map(cellHtml).join("")}</tr>`,
    )
    .join("");

/**
 * RFC-0022 §4: a real table; `data-label` lets the theme stack rows into cards on phones, and
 * `data-phone="hide"` leaves a column out of those cards (never the first, which names the row).
 * RFC-0055 §10 (catalog 1.2): rows in `sort`'s order with `aria-sort` on that column's header
 * alone; a `sortable` column's header carries `data-ch-sortable` (`number` or `text`) and, for a
 * typed column, its cells their sort key (`data-ch-key`), which the table module reads; a table
 * with a sortable column gets the empty status line it speaks in. A table with neither draws as
 * before. In a live surface with bound props the root carries them raw (`data-ch-table`, like
 * `data-ch-chart`), and the surface runtime has the table module redraw the rows when the data
 * changes (§10 "Live redraw"). The rows come from `table-cells.ts`, which the module bundles.
 */
export const tableHtml = defineRenderer(specOf("Table"), (node, ctx) => {
  const p = node.props;
  const locale = ctx.media?.locale ?? "en";
  const columns = (Array.isArray(p.columns) ? p.columns : []).filter(isRow).slice(0, 8);
  const sort = isRow(p.sort) ? p.sort : undefined;
  const sortable = columns.some((c) => c.sortable === true);
  const extra = (c: Record<string, unknown>, i: number) =>
    `${c.align === "end" ? ' data-align="end"' : ""}${i > 0 && c.hideOnPhone === true ? ' data-phone="hide"' : ""}`;
  const order = (c: Record<string, unknown>) =>
    sort && sort.field === c.field
      ? ` aria-sort="${sort.order === "descending" ? "descending" : "ascending"}"`
      : "";
  const sorts = (c: Record<string, unknown>) =>
    c.sortable === true ? ` data-ch-sortable="${sortsByNumber(c) ? "number" : "text"}"` : "";
  const head = columns
    .map(
      (c, i) =>
        `<th scope="col"${extra(c, i)}${order(c)}${sorts(c)}>${escapeHtml(str(c.label))}</th>`,
    )
    .join("");
  // the module fills {column} with the header's text
  const status = sortable
    ? `<span${ctx.part("status", ` data-ch-ascending="${ctx.t("tableSortedAscending")}" data-ch-descending="${ctx.t("tableSortedDescending")}"`)}></span>`
    : "";
  const live = tableIsLive(node) ? ` data-ch-table="${json(node.raw)}"` : "";
  return `<div${ctx.part("root", live)}><table${ctx.part("table", p.striped === true ? ' data-striped="yes"' : "")}><caption>${escapeHtml(str(p.caption))}</caption><thead><tr>${head}</tr></thead><tbody>${rowsHtml(tableRows(p, locale))}</tbody></table>${status}</div>`;
});

/** A live surface's Table whose rows come from the data model: the runtime redraws it. */
const tableIsLive = (node: {
  live?: boolean | undefined;
  raw?: Record<string, unknown> | undefined;
}) => node.live === true && isBinding(node.raw?.rows);

/** Whether a Table needs the table module on load: one of its columns is sortable. */
export const tableNeedsModule = (props: unknown): boolean =>
  isRow(props) &&
  Array.isArray(props.columns) &&
  props.columns.some((c) => isRow(c) && c.sortable === true);
