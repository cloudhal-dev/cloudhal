/**
 * #293: observability settings of the self-host image (RFC-0047 §7, amended 2026-11-29).
 *
 * - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` (`http://` or `https://`, host and port; workerd
 *   POSTs to `/v1/traces` itself) becomes the `otlp` `ExternalServer` of `tracing`. workerd sets
 *   `service.name` to each Worker's service (`admin`, `site`, `d1`, …) and has no setting for
 *   other resource attributes, so every export carries `x-cloudhal-instance` (this instance's
 *   advertise name) and `x-cloudhal-version` headers, which a collector turns into
 *   `service.instance.id` and `service.version` (deploy/docker/otel-collector.yaml).
 *   `OTEL_EXPORTER_OTLP_HEADERS` (`name=value,…`, also `_FILE`) adds a backend's own headers.
 * - **Metrics.** `CLOUDHAL_METRICS_TOKEN` (also `_FILE`, at least 32 characters) turns the admin
 *   Worker's `GET /api/metrics` on for its holder (`@cloudhal/cloudflare`'s `metrics.ts`).
 *
 * The instance header is the only part of the config that differs between instances besides the
 * sockets and `advertise`. It changes no Worker's behaviour, only how its spans are labelled, so
 * the cluster's "identical configuration" rule holds.
 */

export interface OtlpSettings {
  /** `host:port` of the collector's OTLP/HTTP port. */
  readonly address: string;
  readonly tls: boolean;
  /** Sent with every export: the backend's own, then the instance's. */
  readonly headers: readonly (readonly [string, string])[];
}

type Env = Readonly<Record<string, string | undefined>>;

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/** `OTEL_EXPORTER_OTLP_HEADERS`: `name=value` pairs, comma-separated, values URL-encoded (OTel). */
export function otlpHeaders(raw: string | undefined, problems: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (const part of (raw ?? "").split(",")) {
    const pair = part.trim();
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const name = pair.slice(0, Math.max(eq, 0)).trim();
    let value = "";
    try {
      value = decodeURIComponent(pair.slice(eq + 1).trim());
    } catch {
      value = "\n";
    }
    // never the value: it is usually an API key
    if (eq < 1 || !HEADER_NAME.test(name) || /[\r\n]/.test(value))
      problems.push(`OTEL_EXPORTER_OTLP_HEADERS: a malformed pair (${name || "no name"})`);
    else out.push([name.toLowerCase(), value]);
  }
  return out;
}

/** The trace exporter, or `undefined` when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset. */
export function readOtlp(env: Env, instance: string, problems: string[]): OtlpSettings | undefined {
  const raw = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    problems.push("OTEL_EXPORTER_OTLP_ENDPOINT is not a URL (http://otel-collector:4318)");
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    problems.push("OTEL_EXPORTER_OTLP_ENDPOINT is an http:// or https:// OTLP/HTTP endpoint");
  const path = url.pathname.replace(/\/$/, "");
  if (path !== "" && path !== "/v1/traces")
    problems.push(
      "OTEL_EXPORTER_OTLP_ENDPOINT takes no path: workerd posts to /v1/traces on it (use a collector for a backend with a path prefix)",
    );
  const tls = url.protocol === "https:";
  const headers = otlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS, problems).filter(
    ([n]) => n !== "x-cloudhal-instance" && n !== "x-cloudhal-version",
  );
  return {
    address: `${url.hostname}:${url.port || (tls ? "443" : "80")}`,
    tls,
    headers: [...headers, ["x-cloudhal-instance", instance]],
  };
}

/** `CLOUDHAL_METRICS_TOKEN`, checked; `undefined` keeps `/api/metrics` off. */
export function readMetricsToken(env: Env, problems: string[]): string | undefined {
  const token = env.CLOUDHAL_METRICS_TOKEN;
  if (!token) return undefined;
  if (token.length < 32)
    problems.push("CLOUDHAL_METRICS_TOKEN: at least 32 characters (openssl rand -hex 32)");
  return token;
}

const q = (s: string) => JSON.stringify(s);

/** The `otlp` service, with the version header of this image's bundle. */
export function otlpService(o: OtlpSettings | undefined, version: string): string[] {
  if (!o) return [];
  const inject = [...o.headers, ["x-cloudhal-version", version] as const]
    .map(([n, v]) => `(name = ${q(n)}, value = ${q(v)})`)
    .join(", ");
  const options = `(injectRequestHeaders = [${inject}])`;
  const transport = o.tls
    ? `https = (options = ${options}, tlsOptions = (trustBrowserCas = true))`
    : `http = ${options}`;
  return [`(name = "otlp", external = (address = ${q(o.address)}, ${transport}))`];
}

/** The admin Worker's metrics binding, only when the token is set (never in the config text). */
export function metricsBindings(token: string | undefined): string[] {
  return token
    ? [`(name = "CLOUDHAL_METRICS_TOKEN", fromEnvironment = "CLOUDHAL_METRICS_TOKEN")`]
    : [];
}
