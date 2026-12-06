/** Data primitives (RFC-0022 §3–§4): charts drawn as SVG and real tables. */
import { chartInner } from "../../chart.ts";
import { kitWord } from "../../kit-words.ts";
import { escapeHtml } from "../../markdown.ts";
import { defineRenderer, specOf } from "../define.ts";
import { json, str } from "../markup.ts";
import { sortKey, sortRows, sortsByNumber } from "./table-sort.ts";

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

/** A table cell in its column's format (numbers, currency, percent, dates in UTC). */
function cellText(v: unknown, c: Record<string, unknown>, locale: string): string {
  if (v === undefined || v === null || v === "") return "";
  const n = typeof v === "number" ? v : Number(v);
  const digits = Number.isInteger(c.digits) ? Number(c.digits) : undefined;
  try {
    if (c.format === "number" && Number.isFinite(n))
      return new Intl.NumberFormat(locale, { maximumFractionDigits: digits ?? 2 }).format(n);
    if (c.format === "currency" && Number.isFinite(n) && /^[A-Z]{3}$/.test(str(c.currency)))
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: str(c.currency),
        ...(digits !== undefined ? { maximumFractionDigits: digits } : {}),
      }).format(n);
    if (c.format === "percent" && Number.isFinite(n))
      return new Intl.NumberFormat(locale, {
        style: "percent",
        maximumFractionDigits: digits ?? 0,
      }).format(n);
    if (c.format === "date") {
      const d = new Date(str(v));
      if (!Number.isNaN(d.getTime()))
        return new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeZone: "UTC",
        }).format(d);
    }
  } catch {
    // an unknown currency or locale: show the value as it is
  }
  return str(v);
}

/**
 * RFC-0022 §4: a real table; `data-label` lets the theme stack rows into cards on phones, and
 * `data-phone="hide"` leaves a column out of those cards (never the first, which names the row).
 * RFC-0055 §10 (catalog 1.2): rows in `sort`'s order with `aria-sort` on that column's header
 * alone; a `sortable` column's header carries `data-ch-sortable` (`number` or `text`) and, for a
 * typed column, its cells their sort key (`data-ch-key`), which table.1.js reads; a table with a
 * sortable column gets the empty status line it speaks in. A table with neither draws as before.
 */
export const tableHtml = defineRenderer(specOf("Table"), ({ props: p }, ctx) => {
  const locale = ctx.media?.locale ?? "en";
  const columns = (Array.isArray(p.columns) ? p.columns : []).filter(isRow).slice(0, 8);
  const all = (Array.isArray(p.rows) ? p.rows : []).filter(isRow);
  const rows = sortRows(all, columns, p.sort, locale).slice(0, 200);
  const sort = isRow(p.sort) ? p.sort : undefined;
  const hl = isRow(p.highlight) ? p.highlight : undefined;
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
  const key = (v: unknown, c: Record<string, unknown>) => {
    if (c.sortable !== true || !sortsByNumber(c)) return "";
    const k = sortKey(v, c);
    return k === undefined ? "" : ` data-ch-key="${k}"`;
  };
  const body = rows
    .map((r) => {
      const marked = hl && str(r[str(hl.field)]) === str(hl.equals);
      return `<tr${marked ? ' data-highlight="yes"' : ""}>${columns
        .map((c, i) => {
          const v = r[str(c.field)];
          return `<td data-label="${escapeHtml(str(c.label))}"${extra(c, i)}${key(v, c)}>${escapeHtml(cellText(v, c, locale))}</td>`;
        })
        .join("")}</tr>`;
    })
    .join("");
  // the module fills {column} with the header's text
  const status = sortable
    ? `<span${ctx.part("status", ` data-ch-ascending="${ctx.t("tableSortedAscending")}" data-ch-descending="${ctx.t("tableSortedDescending")}"`)}></span>`
    : "";
  return `<div${ctx.part("root")}><table${ctx.part("table", p.striped === true ? ' data-striped="yes"' : "")}><caption>${escapeHtml(str(p.caption))}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${status}</div>`;
});

/** Whether a Table needs table.1.js: one of its columns is sortable. */
export const tableNeedsModule = (props: unknown): boolean =>
  isRow(props) &&
  Array.isArray(props.columns) &&
  props.columns.some((c) => isRow(c) && c.sortable === true);
