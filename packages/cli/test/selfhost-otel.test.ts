/** #293: the self-host image's trace exporter and metrics token settings. */
import { describe, expect, it } from "vitest";
import { metricsBindings, otlpHeaders, otlpService } from "../src/selfhost/otel.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";

const ENV: Record<string, string> = {
  ...Object.fromEntries(
    secretsEnv()
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  ),
  CLOUDHAL_S3_ENDPOINT: "http://seaweedfs:8333",
  CLOUDHAL_S3_BUCKET: "cloudhal",
  CLOUDHAL_CLUSTER_ADVERTISE: "cloudhal-1:7000",
};

describe("the trace exporter", () => {
  it("is off without OTEL_EXPORTER_OTLP_ENDPOINT", () => {
    const s = readSettings(ENV);
    expect(s.otlp).toBeUndefined();
    expect(otlpService(s.otlp, "0.12.0")).toEqual([]);
  });

  it("labels every export with this instance and version, plus the backend's own headers", () => {
    const s = readSettings({
      ...ENV,
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector:4318",
      OTEL_EXPORTER_OTLP_HEADERS: "X-Api-Key=abc%3D123, x-cloudhal-instance=spoofed",
    });
    expect(s.otlp).toEqual({
      address: "otel-collector:4318",
      tls: false,
      headers: [
        ["x-api-key", "abc=123"],
        ["x-cloudhal-instance", "cloudhal-1:7000"],
      ],
    });
    expect(otlpService(s.otlp, "0.12.0")).toEqual([
      '(name = "otlp", external = (address = "otel-collector:4318", http = (injectRequestHeaders = [(name = "x-api-key", value = "abc=123"), (name = "x-cloudhal-instance", value = "cloudhal-1:7000"), (name = "x-cloudhal-version", value = "0.12.0")])))',
    ]);
    const tls = readSettings({ ...ENV, OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.com" });
    expect(otlpService(tls.otlp, "0.12.0")[0]).toContain(
      'address = "otlp.example.com:443", https = (options = (injectRequestHeaders = [',
    );
    expect(otlpService(tls.otlp, "0.12.0")[0]).toContain("tlsOptions = (trustBrowserCas = true)");
  });

  it("refuses a path prefix, another scheme and a malformed header, never echoing a value", () => {
    expect(() =>
      readSettings({ ...ENV, OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.com/otlp" }),
    ).toThrow(/takes no path/);
    expect(() =>
      readSettings({ ...ENV, OTEL_EXPORTER_OTLP_ENDPOINT: "grpc://collector:4317" }),
    ).toThrow(/http:\/\/ or https:\/\//);
    const problems: string[] = [];
    expect(otlpHeaders("novalue, Bad Name=secret-value, ok=1", problems)).toEqual([["ok", "1"]]);
    expect(problems).toHaveLength(2);
    expect(problems.join()).not.toContain("secret-value");
  });
});

describe("the metrics token", () => {
  it("binds the admin Worker through fromEnvironment only, and wants 32 characters", () => {
    expect(readSettings(ENV).metricsToken).toBeUndefined();
    expect(metricsBindings(undefined)).toEqual([]);
    const token = "m".repeat(40);
    expect(readSettings({ ...ENV, CLOUDHAL_METRICS_TOKEN: token }).metricsToken).toBe(token);
    expect(metricsBindings(token)).toEqual([
      '(name = "CLOUDHAL_METRICS_TOKEN", fromEnvironment = "CLOUDHAL_METRICS_TOKEN")',
    ]);
    expect(() => readSettings({ ...ENV, CLOUDHAL_METRICS_TOKEN: "short" })).toThrow(
      /at least 32 characters/,
    );
  });
});
