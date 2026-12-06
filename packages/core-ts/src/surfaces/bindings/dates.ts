/**
 * RFC-0053 §1: the date functions `daysBetween` and `age`. Dates are `YYYY-MM-DD` (what a
 * DateField holds), or an ISO date-time whose first ten characters are one; a day that doesn't
 * exist (`2026-02-30`) is no date. "Today" comes from the caller: the request's date on the server
 * (`ResolveContext.today`, else the current UTC date) and the reader's date in the browser, where
 * the surface runtime recomputes on load, so a cached page corrects itself. `surface-client.ts`
 * carries the same code; a test keeps them equal.
 */

/** A calendar day: year, month (1–12), day, and days since 1970-01-01. */
export interface Day {
  readonly y: number;
  readonly m: number;
  readonly d: number;
  readonly n: number;
}

/** Fixed width, anchored, no quantified run: linear on any input (hard rule 13). */
const DAY = /^\d{4}-\d{2}-\d{2}(?:$|T)/;

export function parseDay(value: unknown): Day | undefined {
  const s = typeof value === "string" ? value : "";
  if (!DAY.test(s)) return undefined;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d)
    return undefined;
  return { y, m, d, n: t.getTime() / 86_400_000 };
}

/** Whole days from `from` to `to` (negative when `to` is earlier); "" when either isn't a date. */
export function daysBetween(from: unknown, to: unknown): number | "" {
  const a = parseDay(from);
  const b = parseDay(to);
  return a && b ? b.n - a.n : "";
}

/**
 * `daysBetween {from, to}` and `age {birth, on}` as surface functions: a missing `from`, `to` or
 * `on` is `today` (the request's date on the server), else the current UTC date.
 */
export function runDateFunction(
  name: "daysBetween" | "age",
  args: Record<string, unknown>,
  today: string | undefined,
): number | "" {
  const or = (v: unknown) =>
    v === undefined || v === null || v === ""
      ? (today ?? new Date().toISOString().slice(0, 10))
      : v;
  return name === "age" ? ageOn(args.birth, or(args.on)) : daysBetween(or(args.from), or(args.to));
}

/** Completed years from `birth` to `on`; "" when either isn't a date or `birth` is later. */
export function ageOn(birth: unknown, on: unknown): number | "" {
  const b = parseDay(birth);
  const o = parseDay(on);
  if (!b || !o || b.n > o.n) return "";
  return o.y - b.y - (o.m < b.m || (o.m === b.m && o.d < b.d) ? 1 : 0);
}
