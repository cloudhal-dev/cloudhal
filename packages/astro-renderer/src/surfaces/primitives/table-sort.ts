/**
 * RFC-0055 §10: a Table's order on the server, final without JavaScript. `sort` orders the rows by
 * its column's typed value (`number`, `currency`, `percent` by number, `date` by time) or, for
 * text, by `Intl.Collator` in the page's language. Rows without a value go last in either order;
 * equal rows keep their data order. table.1.js sorts the same way from the cells' `data-ch-key`
 * (typed columns) or their text (text columns), so a reader's sort agrees with the server's.
 */
import { str } from "../markup.ts";

type Row = Record<string, unknown>;
type Column = Record<string, unknown>;

const TYPED = new Set(["number", "currency", "percent", "date"]);

/** Whether a column sorts by a number (its typed value) rather than by its text. */
export const sortsByNumber = (c: Column) => TYPED.has(str(c.format));

/** A cell's typed sort key: its number, a date's time in ms; `undefined` when it has none. */
export function sortKey(v: unknown, c: Column): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = c.format === "date" ? Date.parse(str(v)) : typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

const collators = new Map<string, Intl.Collator>();
function collator(locale: string): Intl.Collator {
  let c = collators.get(locale);
  if (!c) {
    try {
      c = new Intl.Collator(locale, { numeric: true });
    } catch {
      c = new Intl.Collator("en", { numeric: true });
    }
    collators.set(locale, c);
  }
  return c;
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
  const field = str(col.field);
  const typed = sortsByNumber(col);
  const keyed = rows.map((row, i) => {
    const v = row[field];
    const key = typed
      ? sortKey(v, col)
      : v === undefined || v === null || v === ""
        ? undefined
        : str(v);
    return { row, i, key };
  });
  const text = collator(locale);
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
