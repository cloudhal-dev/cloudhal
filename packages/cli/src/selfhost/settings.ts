/**
 * RFC-0047 §4: the self-host image's settings, read from the environment. Every secret may come
 * from `<NAME>_FILE` instead (Docker and Kubernetes secrets); the file's content, without a final
 * newline, becomes `<NAME>` for workerd, which hands it to the Workers through `fromEnvironment`
 * bindings. Nothing secret goes into the generated config except the cluster key, which workerd
 * reads only from there.
 */
import { readFileSync } from "node:fs";
import { resolveAdvertise } from "./advertise.ts";
import { readAgentsVars } from "./agents-vars.ts";
import { type BrowserSettings, readBrowserSettings } from "./browser-sidecar.ts";
import { type FormsKeySettings, readFormsKeySettings } from "./forms-keys.ts";
import { checkDirtySetVar, checkGcVar } from "./gc-vars.ts";
import { type OtlpSettings, readMetricsToken, readOtlp } from "./otel.ts";
import { type MailSettings, readMailSettings } from "./smtp-settings.ts";

/** The manifest's secrets (RFC-0046 `bindingTemplates.*.secrets`) the image requires. */
export const REQUIRED_SECRETS = [
  "BETTER_AUTH_SECRET",
  "MCP_STATE_KEY",
  "CLOUDHAL_PREVIEW_SECRET",
  "CLOUDHAL_PURGE_TOKEN",
  "CLOUDHAL_DEPLOY_TOKEN",
  "CLOUDHAL_SETUP_TOKEN",
  "CLOUDHAL_COMMENTS_KEY",
] as const;

/**
 * Secrets the manifest lists that an installation may leave unset (RFC-0048 §2.2: the upload
 * signing key, else the preview secret). Unset, workerd gets an empty value for the binding.
 */
/** RFC-0057: without `CLOUDHAL_FORMS_KEY` reader forms stay off (an upgrade needs no new secret). */
export const OPTIONAL_SECRETS = ["CLOUDHAL_UPLOAD_SECRET", "CLOUDHAL_FORMS_KEY"] as const;

/** Read through `_FILE` too, but not handed to the Workers (workerd's own S3 client reads them). */
const STORE_SECRETS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"] as const;

export interface SelfhostSettings {
  readonly s3: {
    readonly endpoint: string;
    readonly bucket: string;
    /** Ends with `/` when not empty. */
    readonly prefix: string;
    readonly region: string;
  };
  readonly cluster: {
    readonly key: string;
    /** Where this instance listens for its peers. */
    readonly address: string;
    /** Where its peers reach it (its lease record). */
    readonly advertise: string;
  };
  /** The one site this installation serves (RFC-0047 decisions 1 and 2). */
  readonly siteId: string;
  readonly siteName: string;
  readonly behindProxy: boolean;
  readonly baseUrl: string | undefined;
  /** Writable: Durable Object SQLite files, the marker of a v2 volume. */
  readonly dataDir: string;
  readonly ports: { readonly studio: number; readonly site: number };
  /** The trace exporter, from `OTEL_EXPORTER_OTLP_ENDPOINT` (#293). */
  readonly otlp: OtlpSettings | undefined;
  /** `CLOUDHAL_METRICS_TOKEN`: `/api/metrics` is on for its holder (#293). */
  readonly metricsToken: string | undefined;
  /** Optional admin vars passed through when set (`CLOUDHAL_AUTOMATIONS`, …). */
  readonly adminVars: Readonly<Record<string, string>>;
  /** RFC-0060 §6: `CLOUDHAL_PASSKEYS=off` turns Studio passkeys off; else they need `baseUrl`. */
  readonly passkeys?: "off" | undefined;
  /** #550: the site Worker's browser-agent vars (`CLOUDHAL_WEBMCP`, `CLOUDHAL_ORIGIN_TRIAL`), when set. */
  readonly siteVars: Readonly<Record<string, string>>;
  /** The SMTP sender behind `EMAIL` (#291), when `CLOUDHAL_SMTP_URL` is set. */
  readonly mail: MailSettings | undefined;
  /** The Chrome sidecar for `render_page` (#292), when `CLOUDHAL_BROWSER_URL` is set. */
  readonly browser: BrowserSettings | undefined;
  /** #546: a rotated `CLOUDHAL_FORMS_KEY` (the previous key and the version). */
  readonly formsKey: FormsKeySettings;
}

export type Env = Readonly<Record<string, string | undefined>>;

const SITE_ID = /^site_[A-Za-z0-9]{6,32}$/;
const PASSED_VARS = [
  "CLOUDHAL_AUTOMATIONS",
  "CLOUDHAL_TICK_BUDGET",
  "CLOUDHAL_COMMENTS_AVAILABLE",
  // RFC-0048: agents' upload links off, or their cap per file.
  "CLOUDHAL_AGENT_UPLOADS",
  "CLOUDHAL_AGENT_UPLOAD_BYTES",
  // RFC-0051 §3's rollback flag: `keep` keeps fresh unknown components instead of a 422.
  "CLOUDHAL_CATALOG_UNKNOWN",
  // RFC-0059 3a-C: the retention sweep's modes (checked at start, `gc-vars.ts`).
  "CLOUDHAL_GC",
  // RFC-0059 A2 (#944), experimental: snapshots from the marked nodes (`on`, `off`; checked too).
  "CLOUDHAL_DIRTY_SET",
];

/**
 * `env` with every `<NAME>_FILE` of a secret resolved into `<NAME>`. A name set both ways is an
 * error, as is an unreadable file; `read` is injected by tests.
 */
export function resolveSecretFiles(
  env: Env,
  read: (file: string) => string = (f) => readFileSync(f, "utf8"),
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...env };
  for (const name of [
    ...REQUIRED_SECRETS,
    ...OPTIONAL_SECRETS,
    ...STORE_SECRETS,
    "CLOUDHAL_CLUSTER_KEY",
    "CLOUDHAL_SITE_ID",
    "CLOUDHAL_SMTP_URL",
    "CLOUDHAL_METRICS_TOKEN",
    "CLOUDHAL_FORMS_KEY_PREVIOUS",
    "OTEL_EXPORTER_OTLP_HEADERS",
  ]) {
    const file = env[`${name}_FILE`];
    if (file === undefined || file === "") continue;
    if (env[name] !== undefined && env[name] !== "")
      throw new Error(`${name} and ${name}_FILE are both set: keep one`);
    let value: string;
    try {
      value = read(file);
    } catch (e) {
      throw new Error(`${name}_FILE: cannot read ${file} (${(e as Error).message})`);
    }
    out[name] = value.endsWith("\n") ? value.slice(0, -1) : value;
    delete out[`${name}_FILE`];
  }
  for (const name of OPTIONAL_SECRETS) out[name] ??= "";
  return out;
}

export const truthy = (v: string | undefined) => /^(1|true|yes|on)$/i.test((v ?? "").trim());

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${name}: a port, 1–65535`);
  return n;
}

/** Every missing or malformed setting, so the operator fixes them in one go. */
function problems(env: Env): string[] {
  const out: string[] = [];
  for (const name of REQUIRED_SECRETS)
    if (!env[name]) out.push(`${name} (or ${name}_FILE) is not set`);
  for (const name of OPTIONAL_SECRETS)
    if (env[name] && (env[name] as string).length < 32)
      out.push(
        `${name}: at least 32 characters when set (openssl rand -hex 32), or leave it unset`,
      );
  const key = env.CLOUDHAL_CLUSTER_KEY ?? "";
  if (key.length < 32)
    out.push("CLOUDHAL_CLUSTER_KEY: at least 32 characters (openssl rand -hex 32)");
  if (!env.CLOUDHAL_S3_ENDPOINT) out.push("CLOUDHAL_S3_ENDPOINT is not set (the S3 store's URL)");
  if (!env.CLOUDHAL_S3_BUCKET) out.push("CLOUDHAL_S3_BUCKET is not set");
  if (!SITE_ID.test(env.CLOUDHAL_SITE_ID ?? ""))
    out.push(
      "CLOUDHAL_SITE_ID: site_ followed by 6 to 32 letters or digits (cloudhal selfhost secrets)",
    );
  if (truthy(env.CLOUDHAL_BEHIND_PROXY) && !env.CLOUDHAL_BASE_URL)
    out.push("CLOUDHAL_BEHIND_PROXY=1 needs CLOUDHAL_BASE_URL, the origin browsers open Studio at");
  if (env.CLOUDHAL_BASE_URL && baseOrigin(env.CLOUDHAL_BASE_URL) === undefined)
    out.push(
      "CLOUDHAL_BASE_URL: an http:// or https:// origin without a path, such as https://studio.example.com",
    );
  return out;
}

/**
 * `CLOUDHAL_BASE_URL` as an origin, by `cloudhal studio`'s rules (`parseBaseUrl`; this folder
 * imports only siblings): http or https, a host and an optional port. The admin Worker reads it as
 * its public origin (#750) and refuses anything else.
 */
export function baseOrigin(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    return undefined;
  return url.origin;
}

/**
 * #750: without `CLOUDHAL_BASE_URL`, sign-in, the OAuth issuer and mailed links follow each
 * request's `Host`, which anyone reaching the port can set. A note at start, not a refusal: a
 * machine-local quickstart needs no public origin.
 */
export function baseUrlNote(s: Pick<SelfhostSettings, "baseUrl">): string | undefined {
  if (s.baseUrl) return undefined;
  return "selfhost: CLOUDHAL_BASE_URL is not set, so sign-in, the OAuth issuer and the links Studio mails (password resets, invites) take each request's host, which a client can forge. Set it to the origin browsers open Studio at before the port is reachable from other machines.";
}

/** `CLOUDHAL_S3_PREFIX` without leading slashes, ending with `/` when not empty. */
export function storePrefix(raw: string | undefined): string {
  const prefix = (raw ?? "").replace(/^\/+/, "");
  return prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`;
}

/** The settings, or one error listing every problem. `env` has its `_FILE`s resolved. */
export function readSettings(
  env: Env,
  read: (file: string) => string = (f) => readFileSync(f, "utf8"),
): SelfhostSettings {
  const found = problems(env);
  const mail = readMailSettings(env, found, read);
  const sitePort = port(env, "CLOUDHAL_SITE_PORT", 8788);
  const browser = readBrowserSettings(env, sitePort, found);
  const clusterPort = port(env, "CLOUDHAL_CLUSTER_PORT", 7000);
  const advertise = resolveAdvertise(env.CLOUDHAL_CLUSTER_ADVERTISE, clusterPort);
  const otlp = readOtlp(env, advertise, found);
  const metricsToken = readMetricsToken(env, found);
  const formsKey = readFormsKeySettings(env, found);
  const siteVars = readAgentsVars(env, found);
  checkGcVar(env, found);
  checkDirtySetVar(env, found);
  if (found.length > 0)
    throw new Error(`the self-host settings are incomplete:\n  - ${found.join("\n  - ")}`);
  const adminVars: Record<string, string> = {};
  for (const name of PASSED_VARS) if (env[name]) adminVars[name] = env[name] as string;
  return {
    s3: {
      endpoint: env.CLOUDHAL_S3_ENDPOINT as string,
      bucket: env.CLOUDHAL_S3_BUCKET as string,
      prefix: storePrefix(env.CLOUDHAL_S3_PREFIX),
      region: env.CLOUDHAL_S3_REGION || "us-east-1",
    },
    cluster: {
      key: env.CLOUDHAL_CLUSTER_KEY as string,
      address: `0.0.0.0:${clusterPort}`,
      advertise,
    },
    siteId: env.CLOUDHAL_SITE_ID as string,
    siteName: env.CLOUDHAL_SITE_NAME || "My site",
    behindProxy: truthy(env.CLOUDHAL_BEHIND_PROXY),
    baseUrl: env.CLOUDHAL_BASE_URL ? baseOrigin(env.CLOUDHAL_BASE_URL) : undefined,
    dataDir: env.CLOUDHAL_DATA_DIR || "/data",
    ports: {
      studio: port(env, "CLOUDHAL_PORT", 8787),
      site: sitePort,
    },
    otlp,
    metricsToken,
    adminVars,
    ...(env.CLOUDHAL_PASSKEYS?.trim().toLowerCase() === "off" ? { passkeys: "off" as const } : {}),
    siteVars,
    mail,
    browser,
    formsKey,
  };
}
