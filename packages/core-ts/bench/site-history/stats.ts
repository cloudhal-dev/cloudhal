/** Percentiles, spreads and markdown tables for the bench's report. */
export function quantile(values: readonly number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? Number.NaN;
}
export const median = (values: readonly number[]) => quantile(values, 0.5);

const f1 = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));
/** `median (lowest–highest)` of one number per round. */
export const spread = (values: readonly number[]) =>
  `${f1(median(values))} (${f1(Math.min(...values))}–${f1(Math.max(...values))})`;
export const p50p95 = (values: readonly number[]) =>
  `${f1(median(values))} / ${f1(quantile(values, 0.95))}`;
export const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

export function table(
  head: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  const line = (cells: readonly (string | number)[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}
