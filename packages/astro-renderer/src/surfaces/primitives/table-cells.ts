/**
 * RFC-0055 §10: a Table's rows, the same on the server and in the reader's browser. This file is
 * self-contained (no imports, no outer names, `Intl` only), like `chartInner`: `tableHtml` draws
 * the first rows with it, and `runtime-src/table.ts` bundles it into `table.<n>.js`, which redraws
 * a live table's rows when its bound data changes (§10 "Live redraw"). So a cell's text, its sort
 * key and the rows' order can never differ between the two. `test/table-live.test.ts` pins this
 * file's hash: a change here is a change to the served module, which needs a new version.
 *
 * `sort` orders the rows by its column's typed value (`number`, `currency`, `percent` by number,
 * `date` by time) or, for text, by `Intl.Collator` in the page's language. Rows without a value go
 * last in either order; equal rows keep their data order.
 */

export type Row = Record<string, unknown>;
export type Column = Record<string, unknown>;

/** A value as text, as `markup.ts`'s `str`: empty for `undefined` and `null`. */
export const cellStr = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

/** Whether a column sorts by a number (its typed value) rather than by its text. */
export const sortsByNumber = (c: Column): boolean =>
  c.format === "number" || c.format === "currency" || c.format === "percent" || c.format === "date";

/** A cell's typed sort key: its number, a date's time in ms; `undefined` when it has none. */
export function sortKey(v: unknown, c: Column): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = c.format === "date" ? Date.parse(cellStr(v)) : typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** The rows in `sort`'s order (a copy); the same rows when `sort` names no column. */
export function sortRows(
  rows: readonly Row[],
  columns: readonly Column[],
  sort: unknown,
  locale: string,
): Row[] {
  const s = sort && typeof sort === "object" ? (sort as Record<string, unknown>) : undefined;
  const col = s ? columns.find((c) => c.field === s.field) : undefined;
  if (!s || !col) return [...rows];
  const dir = s.order === "descending" ? -1 : 1;
  const field = cellStr(col.field);
  const typed = sortsByNumber(col);
  const keyed = rows.map((row, i) => {
    const v = row[field];
    const key = typed
      ? sortKey(v, col)
      : v === undefined || v === null || v === ""
        ? undefined
        : cellStr(v);
    return { row, i, key };
  });
  let text: Intl.Collator;
  try {
    text = new Intl.Collator(locale, { numeric: true });
  } catch {
    text = new Intl.Collator("en", { numeric: true });
  }
  keyed.sort((a, b) => {
    if (a.key === undefined || b.key === undefined)
      return a.key === b.key ? a.i - b.i : a.key === undefined ? 1 : -1;
    const by =
      typeof a.key === "number" && typeof b.key === "number"
        ? a.key - b.key
        : text.compare(String(a.key), String(b.key));
    return by === 0 ? a.i - b.i : by * dir;
  });
  return keyed.map((k) => k.row);
}

/** A table cell in its column's format (numbers, currency, percent, dates in UTC). */
export function cellText(v: unknown, c: Column, locale: string): string {
  if (v === undefined || v === null || v === "") return "";
  const n = typeof v === "number" ? v : Number(v);
  const digits = Number.isInteger(c.digits) ? Number(c.digits) : undefined;
  const code = cellStr(c.currency);
  try {
    if (c.format === "number" && Number.isFinite(n))
      return new Intl.NumberFormat(locale, { maximumFractionDigits: digits ?? 2 }).format(n);
    if (c.format === "currency" && Number.isFinite(n) && /^[A-Z]{3}$/.test(code))
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: code,
        ...(digits !== undefined ? { maximumFractionDigits: digits } : {}),
      }).format(n);
    if (c.format === "percent" && Number.isFinite(n))
      return new Intl.NumberFormat(locale, {
        style: "percent",
        maximumFractionDigits: digits ?? 0,
      }).format(n);
    if (c.format === "date") {
      const d = new Date(cellStr(v));
      if (!Number.isNaN(d.getTime()))
        return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(d);
    }
  } catch {
    // an unknown currency or locale: show the value as it is
  }
  return cellStr(v);
}

/** One drawn cell: its text and the attributes the server writes on its `<td>`, in order. */
export interface Cell {
  readonly text: string;
  readonly attrs: readonly (readonly [string, string])[];
}

/** One drawn row: its cells and whether `highlight` marks it. */
export interface DrawnRow {
  readonly cells: readonly Cell[];
  readonly marked: boolean;
}

const isRow = (r: unknown): r is Row => typeof r === "object" && r !== null && !Array.isArray(r);

/**
 * The rows a Table draws from its props, in order and capped: at most 8 columns and 200 rows, each
 * cell with `data-label`, `data-align`, `data-phone` and (sortable typed columns) `data-ch-key`.
 * `sort` overrides `props.sort` (the module passes the reader's current sort).
 */
export function tableRows(props: Row, locale: string, sort: unknown = props.sort): DrawnRow[] {
  const columns = (Array.isArray(props.columns) ? props.columns : []).filter(isRow).slice(0, 8);
  const all = (Array.isArray(props.rows) ? props.rows : []).filter(isRow);
  const hl = isRow(props.highlight) ? props.highlight : undefined;
  return sortRows(all, columns, sort, locale)
    .slice(0, 200)
    .map((r) => ({
      marked: !!hl && cellStr(r[cellStr(hl.field)]) === cellStr(hl.equals),
      cells: columns.map((c, i) => {
        const v = r[cellStr(c.field)];
        const attrs: [string, string][] = [["data-label", cellStr(c.label)]];
        if (c.align === "end") attrs.push(["data-align", "end"]);
        if (i > 0 && c.hideOnPhone === true) attrs.push(["data-phone", "hide"]);
        const k = c.sortable === true && sortsByNumber(c) ? sortKey(v, c) : undefined;
        if (k !== undefined) attrs.push(["data-ch-key", String(k)]);
        return { text: cellText(v, c, locale), attrs };
      }),
    }));
}
