/**
 * `GET /api/metrics` (#293; RFC-0047 §7, amended 2026-11-29): one instance's metrics in the
 * Prometheus text format (0.0.4), for a scraper that reaches each instance directly. Off unless
 * `CLOUDHAL_METRICS_TOKEN` is set; then only `Authorization: Bearer <that token>` reads it (any
 * other caller gets 401, and 404 while it is off). The token grants nothing else.
 *
 * - **Counters live in the isolate.** workerd runs one isolate per Worker per instance, so they
 *   are that instance's, from `cloudhal_process_start_time_seconds` on; a restart resets them,
 *   which Prometheus' `rate()` handles. On Cloudflare, with many isolates, they mean little, and
 *   traces and Workers Analytics are the tools there.
 * - **Gauges are read when scraped:** the scheduler's last tick (D1), and the site Worker's own
 *   counters through `SITE` (`/__cloudhal/metrics`, Bearer `CLOUDHAL_PURGE_TOKEN`).
 * - **Bounded labels only:** Worker, area of the path, status class, outcome, store. No paths,
 *   site ids, users or agents.
 */
import {
  METRIC_BUCKETS as BUCKETS,
  DRIFT_COUNTS,
  Histogram,
  RequestMetrics,
  type RequestMetricsJson,
  type MetricSeries as Series,
  SNAPSHOT_COUNTS,
  SNAPSHOT_READS,
} from "@cloudhal/core-ts";
import { type SchedulerMode, schedulerHealthReport } from "@cloudhal/core-ts/releases";
import { D1Driver } from "@cloudhal/storage/d1";

export const METRICS_PATH = "/api/metrics";
export const SITE_METRICS_URL = "https://site.internal/__cloudhal/metrics";
/** A Prometheus text line's number. */
const num = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 1e6) / 1e6) : "NaN");

function histogramLines(name: string, all: Record<string, Series>): string[] {
  const out: string[] = [];
  for (const [labels, s] of Object.entries(all)) {
    const pre = labels ? `${labels},` : "";
    BUCKETS.forEach((le, i) => {
      out.push(`${name}_bucket{${pre}le="${le}"} ${s.buckets[i]}`);
    });
    out.push(`${name}_bucket{${pre}le="+Inf"} ${s.count}`);
    out.push(`${name}_sum${labels ? `{${labels}}` : ""} ${num(s.sum)}`);
    out.push(`${name}_count${labels ? `{${labels}}` : ""} ${s.count}`);
  }
  return out;
}

const family = (name: string, type: string, help: string, lines: string[]) =>
  [`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, ...lines].join("\n");

/** The site Worker's counters, as `/__cloudhal/metrics` answers them. */
export type SiteMetrics = RequestMetricsJson;

/** Which part of Studio's origin a path belongs to: a small, fixed set of labels. */
export function area(pathname: string): string {
  if (pathname === "/mcp" || pathname.startsWith("/mcp/")) return "mcp";
  if (pathname.startsWith("/api/auth/")) return "auth";
  if (pathname.startsWith("/api/admin/")) return "admin";
  if (pathname.startsWith("/api/")) return "api";
  if (pathname.startsWith("/.well-known/")) return "oauth";
  return "studio";
}

/** This isolate's admin metrics. */
export class AdminMetrics {
  readonly requests = new RequestMetrics();
  readonly publishes = new Histogram();
  readonly #storeErrors = new Map<string, number>();
  readonly startedAt = Date.now();

  storeError(store: "d1" | "r2"): void {
    this.#storeErrors.set(store, (this.#storeErrors.get(store) ?? 0) + 1);
  }

  /** The exposition, with what was read at scrape time. */
  text(read: {
    scheduler?: { secondsSinceTick?: number; lagSeconds?: number; healthy: boolean };
    site?: SiteMetrics;
  }) {
    const reqs = this.requests.toJSON();
    const counts = Object.entries(reqs.requests).map(([l, n]) =>
      `{worker="admin",${l}}`.concat(` ${n}`),
    );
    const durations: Record<string, Series> = {};
    for (const [l, s] of Object.entries(reqs.durations)) durations[`worker="admin",${l}`] = s;
    for (const [l, n] of Object.entries(read.site?.requests ?? {}))
      counts.push(`{worker="site",${l}} ${n}`);
    for (const [l, s] of Object.entries(read.site?.durations ?? {}))
      durations[l ? `worker="site",${l}` : `worker="site"`] = s;
    const errors = ["d1", "r2"].map((s) => `{store="${s}"} ${this.#storeErrors.get(s) ?? 0}`);
    const out = [
      family(
        "cloudhal_http_requests_total",
        "counter",
        "Requests this instance's admin and site Workers answered, by area and status class.",
        counts.map((c) => `cloudhal_http_requests_total${c}`),
      ),
      family(
        "cloudhal_http_request_duration_seconds",
        "histogram",
        "Time to answer a request.",
        histogramLines("cloudhal_http_request_duration_seconds", durations),
      ),
      family(
        "cloudhal_publish_duration_seconds",
        "histogram",
        "Time of a publish asked for over the API or MCP, by how and outcome.",
        histogramLines("cloudhal_publish_duration_seconds", this.publishes.toJSON()),
      ),
      family(
        "cloudhal_store_errors_total",
        "counter",
        "Database statements and media operations that failed (after any retries).",
        errors.map((e) => `cloudhal_store_errors_total${e}`),
      ),
      family(
        "cloudhal_snapshot_contention_total",
        "counter",
        "Snapshots that met another one of their site: retries, saves another one recorded, and snapshots written unguarded after two seconds.",
        Object.entries(SNAPSHOT_COUNTS).map(
          ([outcome, n]) => `cloudhal_snapshot_contention_total{outcome="${outcome}"} ${n}`,
        ),
      ),
      family(
        "cloudhal_snapshot_reads_total",
        "counter",
        "Snapshots written while CLOUDHAL_DIRTY_SET is on: patched from the marked nodes, or why every node was read.",
        Object.entries(SNAPSHOT_READS).map(
          ([how, n]) => `cloudhal_snapshot_reads_total{how="${how}"} ${n}`,
        ),
      ),
      family(
        "cloudhal_snapshot_checks_total",
        "counter",
        "Sites whose newest snapshot the daily check compared with their content: same, drift (repaired), skipped (the next snapshot reads everything anyway), unreadable, failed.",
        Object.entries(DRIFT_COUNTS).map(
          ([outcome, n]) => `cloudhal_snapshot_checks_total{outcome="${outcome}"} ${n}`,
        ),
      ),
    ];
    if (read.scheduler) {
      const s = read.scheduler;
      out.push(
        family("cloudhal_scheduler_healthy", "gauge", "1 while the scheduler ticks on time.", [
          `cloudhal_scheduler_healthy ${s.healthy ? 1 : 0}`,
        ]),
      );
      if (s.lagSeconds !== undefined)
        out.push(
          family(
            "cloudhal_scheduler_lag_seconds",
            "gauge",
            "How late the oldest due release or automation run was at the last tick.",
            [`cloudhal_scheduler_lag_seconds ${num(s.lagSeconds)}`],
          ),
        );
      if (s.secondsSinceTick !== undefined)
        out.push(
          family(
            "cloudhal_scheduler_seconds_since_tick",
            "gauge",
            "Seconds since the scheduler's last tick (it ticks every minute).",
            [`cloudhal_scheduler_seconds_since_tick ${num(s.secondsSinceTick)}`],
          ),
        );
    }
    out.push(
      family(
        "cloudhal_process_start_time_seconds",
        "gauge",
        "When this isolate's counters started.",
        [`cloudhal_process_start_time_seconds ${num(this.startedAt / 1000)}`],
      ),
    );
    return `${out.join("\n")}\n`;
  }
}

/** One per isolate. */
export const ADMIN_METRICS = new AdminMetrics();

/** Equal tokens, compared without an early exit. */
export function sameToken(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] as number);
  return diff === 0;
}

export interface MetricsEnv {
  CLOUDHAL_METRICS_TOKEN?: string;
  CLOUDHAL_PURGE_TOKEN?: string;
  CLOUDHAL_SCHEDULER?: string;
  DB: D1Database;
  SITE?: { fetch(input: string, init?: RequestInit): Promise<Response> };
}

const plain = (status: number, text: string, extra: Record<string, string> = {}) =>
  new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra },
  });

async function readNow(env: MetricsEnv, metrics: AdminMetrics) {
  const sql = new D1Driver(env.DB, { onError: () => metrics.storeError("d1") });
  const mode: SchedulerMode = env.CLOUDHAL_SCHEDULER === "cron" ? "cron" : "alarm";
  const scheduler = await schedulerHealthReport(sql, { now: new Date(), mode })
    .then((h) => ({
      healthy: h.healthy,
      ...(h.lagSeconds !== undefined ? { lagSeconds: h.lagSeconds } : {}),
      ...(h.lastTickAt
        ? { secondsSinceTick: Math.max(0, (Date.now() - Date.parse(h.lastTickAt)) / 1000) }
        : {}),
    }))
    .catch(() => undefined);
  let site: SiteMetrics | undefined;
  if (env.SITE && env.CLOUDHAL_PURGE_TOKEN) {
    const res = await env.SITE.fetch(SITE_METRICS_URL, {
      headers: { authorization: `Bearer ${env.CLOUDHAL_PURGE_TOKEN}` },
    }).catch(() => undefined);
    if (res?.ok) site = (await res.json().catch(() => undefined)) as SiteMetrics | undefined;
  }
  return { ...(scheduler ? { scheduler } : {}), ...(site ? { site } : {}) };
}

/** The `/api/metrics` answer. */
export async function metricsResponse(
  request: Request,
  env: MetricsEnv,
  metrics: AdminMetrics = ADMIN_METRICS,
): Promise<Response> {
  const token = env.CLOUDHAL_METRICS_TOKEN;
  if (!token) return plain(404, "not found");
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), token))
    return plain(401, "unauthorized", { "www-authenticate": 'Bearer realm="metrics"' });
  if (request.method !== "GET") return plain(405, "method not allowed", { allow: "GET" });
  return plain(200, metrics.text(await readNow(env, metrics)), {
    "content-type": "text/plain; version=0.0.4; charset=utf-8",
  });
}

/** `api` for a publish in Studio's API, `mcp` for the `publish` tool; undefined otherwise. */
async function publishVia(request: Request, url: URL): Promise<string | undefined> {
  if (request.method !== "POST") return undefined;
  const parts = url.pathname.split("/");
  if (
    parts.length === 7 &&
    parts[2] === "sites" &&
    parts[4] === "releases" &&
    parts[6] === "publish-now"
  )
    return "api";
  const snapshots = parts.length === 5 && parts[2] === "sites" && parts[4] === "snapshots";
  if (!snapshots && url.pathname !== "/mcp") return undefined;
  const body = (await request
    .clone()
    .json()
    .catch(() => undefined)) as {
    publish?: unknown;
    method?: unknown;
    params?: { name?: unknown };
  };
  if (snapshots) return body?.publish === true ? "api" : undefined;
  return body?.method === "tools/call" && body.params?.name === "publish" ? "mcp" : undefined;
}

type AnyFetch = (request: Request, env: never, ctx: ExecutionContext) => Promise<Response>;

/** The admin Worker with `/api/metrics` and its counters around every request. */
export function instrumentAdmin<W extends { fetch: AnyFetch }>(
  worker: W,
  metrics: AdminMetrics = ADMIN_METRICS,
): W {
  const fetch = async (
    request: Request,
    env: Parameters<W["fetch"]>[1] & MetricsEnv,
    ctx: ExecutionContext,
  ): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === METRICS_PATH) return metricsResponse(request, env, metrics);
    const started = Date.now();
    const via = await publishVia(request, url);
    const done = (status: number) => {
      const seconds = (Date.now() - started) / 1000;
      metrics.requests.record(`area="${area(url.pathname)}"`, status, seconds);
      if (via)
        metrics.publishes.observe(
          `via="${via}",outcome="${status < 400 ? "ok" : "failed"}"`,
          seconds,
        );
    };
    try {
      const res = await worker.fetch(request, env as never, ctx);
      done(res.status);
      return res;
    } catch (error) {
      done(500);
      throw error;
    }
  };
  return { ...worker, fetch } as W;
}

/** An R2 bucket whose failed operations count as store errors. */
export function watchedBucket(bucket: R2Bucket, metrics: AdminMetrics = ADMIN_METRICS): R2Bucket {
  return new Proxy(bucket, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const out = (value as (...a: unknown[]) => unknown).apply(target, args);
        return out instanceof Promise
          ? out.catch((e: unknown) => {
              metrics.storeError("r2");
              throw e;
            })
          : out;
      };
    },
  });
}

/** The admin Worker's database, its failures counted. */
export function adminSql(env: { DB: D1Database }, metrics: AdminMetrics = ADMIN_METRICS): D1Driver {
  return new D1Driver(env.DB, { onError: () => metrics.storeError("d1") });
}
