/**
 * Per-isolate request counters (#293): the admin Worker's `/api/metrics` renders them, and the
 * site Worker hands its own over as JSON (`/__cloudhal/metrics`). Plain numbers only, no I/O, so
 * they are safe in any Worker. Labels are preformatted Prometheus label text (`a="x",b="y"`) from
 * a small fixed set; never paths, ids or users.
 */

/** Seconds: from a cached read to a slow publish. */
export const METRIC_BUCKETS: readonly number[] = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

export interface MetricSeries {
  buckets: number[];
  sum: number;
  count: number;
}

/** A histogram per label set (`a="x",b="y"`), in fixed buckets. */
export class Histogram {
  readonly #series = new Map<string, MetricSeries>();

  observe(labels: string, seconds: number): void {
    let s = this.#series.get(labels);
    if (!s) {
      s = { buckets: METRIC_BUCKETS.map(() => 0), sum: 0, count: 0 };
      this.#series.set(labels, s);
    }
    for (let i = 0; i < METRIC_BUCKETS.length; i++)
      if (seconds <= (METRIC_BUCKETS[i] as number)) s.buckets[i] = (s.buckets[i] ?? 0) + 1;
    s.sum += seconds;
    s.count++;
  }

  /** The series as JSON (the site Worker hands its own over this way). */
  toJSON(): Record<string, MetricSeries> {
    return Object.fromEntries(this.#series);
  }
}

/** What a Worker counts about the requests it answers. */
export class RequestMetrics {
  readonly #counts = new Map<string, number>();
  readonly durations = new Histogram();

  record(labels: string, status: number, seconds: number): void {
    const key = `${labels ? `${labels},` : ""}class="${Math.min(5, Math.max(1, Math.floor(status / 100)))}xx"`;
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1);
    this.durations.observe(labels, seconds);
  }

  toJSON(): { requests: Record<string, number>; durations: Record<string, MetricSeries> } {
    return { requests: Object.fromEntries(this.#counts), durations: this.durations.toJSON() };
  }
}

/** The site Worker's counters, as `/__cloudhal/metrics` answers them. */
export type SiteMetrics = ReturnType<RequestMetrics["toJSON"]>;

/** A Worker's counters as JSON. */
export type RequestMetricsJson = ReturnType<RequestMetrics["toJSON"]>;
