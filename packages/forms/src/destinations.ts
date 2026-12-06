/**
 * Destinations and providers (RFC-0057 §3). A destination is where a site's form posts go; a
 * provider is a preset over one of three transports (a fixed body shape and fixed headers), kept
 * here as data so the pipeline has one code path per transport, never one per provider.
 *
 * Destinations are operational settings that only a person with `site:settings` changes (RFC-0057
 * §6): agents can't read, set or test them. This module holds the shapes and the pure checks;
 * `@cloudhal/forms/sql` stores them in `form_settings.destinations`.
 */

import { checkEmail, newCommentsId, normalizeEmail } from "@cloudhal/comments";
import type { FormRef } from "@cloudhal/core-contracts";
import { FormSettingsError } from "./errors.ts";

export type FormTransport = "email" | "webhook" | "service";
export type FormProvider = "mailbox" | "webhook" | "sheet-script" | "form-endpoint" | "worker";
/** `mail`: a text summary plus the JSON document as an attachment; `form`: urlencoded fields. */
export type FormBody = "mail" | "json" | "form";

export interface FormDestination {
  /** `dst_` and 12 base-32 characters. */
  readonly id: string;
  readonly provider: FormProvider;
  /** 1–60 characters, shown in Studio. */
  readonly label: string;
  /** Which Forms send here: all of the site's, or at most 50 refs. */
  readonly forms: "all" | readonly FormRef[];
  /** `mailbox`: 1–5 addresses the owner verified with the mail binding. */
  readonly to?: readonly string[];
  /** `webhook`, `sheet-script`, `form-endpoint`. */
  readonly url?: string;
  /** `worker`: the site Worker's service binding, `FORM_<NAME>`. */
  readonly binding?: string;
  /** `mailbox`, opt-in: the Form field whose email value becomes `Reply-To`. */
  readonly replyTo?: string;
}

export interface ProviderSpec {
  readonly transport: FormTransport;
  readonly body: FormBody;
  /** Carries `Cloudhal-Signature` (an HMAC under the destination's `webhook:<id>` secret). */
  readonly signed: boolean;
  /** The destination fields this provider takes; `to`, `url` and `binding` are required. */
  readonly fields: readonly ("to" | "url" | "binding" | "replyTo")[];
  /** Hosts a `url` must be on, when the provider is tied to some (exact names). */
  readonly hosts?: readonly string[];
  /** A `302` answer counts as delivered and is never followed (Apps Script, RFC-0057 §3). */
  readonly redirectIsDelivery?: true;
}

/**
 * Hosted form services that take a plain urlencoded post at their own endpoint. A short reviewed
 * list: a host is added in a minor, after checking it answers a form post without a script.
 */
export const FORM_ENDPOINT_HOSTS: readonly string[] = [
  "formspree.io",
  "getform.io",
  "usebasin.com",
  "formcarry.com",
];

export const SHEET_SCRIPT_HOST = "script.google.com";

export const FORM_PROVIDERS: Readonly<Record<FormProvider, ProviderSpec>> = {
  mailbox: { transport: "email", body: "mail", signed: false, fields: ["to", "replyTo"] },
  webhook: { transport: "webhook", body: "json", signed: true, fields: ["url"] },
  "sheet-script": {
    transport: "webhook",
    body: "json",
    signed: true,
    fields: ["url"],
    hosts: [SHEET_SCRIPT_HOST],
    redirectIsDelivery: true,
  },
  "form-endpoint": {
    transport: "webhook",
    body: "form",
    signed: false,
    fields: ["url"],
    hosts: FORM_ENDPOINT_HOSTS,
  },
  worker: { transport: "service", body: "json", signed: false, fields: ["binding"] },
};

export const MAX_DESTINATIONS = 5;
export const MAX_DESTINATION_FORMS = 50;
export const MAX_RECIPIENTS = 5;
export const MAX_URL_LENGTH = 2048;

export const DESTINATION_ID = /^dst_[0-9A-HJKMNP-TV-Z]{12}$/;
export const SERVICE_BINDING = /^FORM_[A-Z0-9_]{1,40}$/;
const FIELD_NAME = /^[a-z][a-z0-9_]{0,31}$/;
const NODE_ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const SURFACE_ID = /^(?:[a-z]+_[A-Za-z0-9]{6,32}|[a-z][a-z0-9-]{0,40})$/;
const COMPONENT_ID = /^[a-z][a-z0-9-]{0,40}$/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS = /^[0-9]+$/;
const KEYS = new Set(["id", "provider", "label", "forms", "to", "url", "binding", "replyTo"]);

/** A fresh destination id. */
export const newDestinationId = (): string => newCommentsId("dst", 12);

/** The `form_secrets` name of a destination's webhook signing secret. */
export const webhookSecretName = (destinationId: string): string => `webhook:${destinationId}`;

export interface DestinationCheckOptions {
  /**
   * The deployment's own hosts (the site's domains, the admin's, `*.workers.dev` names): a webhook
   * never posts back into Cloudhal. A host matches itself and its subdomains.
   */
  readonly ownHosts?: readonly string[];
}

const fail = (message: string): never => {
  throw new FormSettingsError(message);
};

/** Whether `host` is a public DNS name: lower-case labels, a dot, no IP literal. */
function isDnsName(host: string): boolean {
  if (host.length === 0 || host.length > 253 || !host.includes(".")) return false;
  const labels = host.split(".");
  if (!labels.every((l) => DNS_LABEL.test(l))) return false;
  const tld = labels[labels.length - 1] ?? "";
  if (ALL_DIGITS.test(tld)) return false; // an IPv4 address
  return !["localhost", "local", "internal", "home", "lan", "test", "invalid"].includes(tld);
}

const isOwnHost = (host: string, own: readonly string[]): boolean =>
  own.some((o) => {
    const h = o.toLowerCase();
    return host === h || host.endsWith(`.${h}`);
  });

/**
 * Checks a webhook-transport URL (RFC-0057 §3): https, a DNS name, port 443, no credentials or
 * fragment, never one of the deployment's own hosts, and on the provider's hosts when it has some.
 * The transport checks the resolved address again when it sends (`safeFetch`).
 */
export function checkDestinationUrl(
  raw: unknown,
  spec: ProviderSpec,
  options: DestinationCheckOptions = {},
): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_LENGTH)
    return fail(`url is 1 to ${MAX_URL_LENGTH} characters`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("url is not a URL");
  }
  if (url.protocol !== "https:") fail("url must use https");
  if (url.username !== "" || url.password !== "") fail("url must not hold a user name or password");
  if (url.port !== "") fail("url must use port 443");
  if (url.hash !== "") fail("url must not have a fragment");
  const host = url.hostname;
  if (!isDnsName(host)) fail("url must name a public DNS host");
  if (isOwnHost(host, options.ownHosts ?? [])) fail("url must not point at this deployment");
  if (spec.hosts && !spec.hosts.includes(host))
    fail(`url must be on ${spec.hosts.join(", ")} for this provider`);
  if (
    spec.redirectIsDelivery &&
    !(url.pathname.startsWith("/macros/s/") && url.pathname.endsWith("/exec"))
  )
    fail("url must be an Apps Script web app's /exec address");
  return url.href;
}

function checkRecipients(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RECIPIENTS)
    return fail(`to is a list of 1 to ${MAX_RECIPIENTS} addresses`);
  const out: string[] = [];
  for (const r of raw) {
    const e = typeof r === "string" && r.length <= 254 ? normalizeEmail(r) : undefined;
    const domain = e ? e.slice(e.lastIndexOf("@") + 1) : "";
    if (!e || checkEmail(e) !== undefined || !isDnsName(domain)) fail("to holds email addresses");
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

function checkFormRef(raw: unknown): FormRef {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return fail("forms holds form refs");
  const r = raw as Record<string, unknown>;
  const keys = Object.keys(r);
  if (
    keys.length !== 3 ||
    !keys.every((k) => k === "nodeId" || k === "surfaceId" || k === "componentId")
  )
    fail("a form ref is { nodeId, surfaceId, componentId }");
  const { nodeId, surfaceId, componentId } = r;
  if (
    typeof nodeId !== "string" ||
    !NODE_ID.test(nodeId) ||
    typeof surfaceId !== "string" ||
    surfaceId.length > 48 ||
    !SURFACE_ID.test(surfaceId) ||
    typeof componentId !== "string" ||
    !COMPONENT_ID.test(componentId)
  )
    fail("forms holds form refs");
  return { nodeId, surfaceId, componentId } as FormRef;
}

const sameRef = (a: FormRef, b: FormRef): boolean =>
  a.nodeId === b.nodeId && a.surfaceId === b.surfaceId && a.componentId === b.componentId;

function checkForms(raw: unknown): "all" | FormRef[] {
  if (raw === "all") return "all";
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_DESTINATION_FORMS)
    return fail(`forms is "all" or a list of 1 to ${MAX_DESTINATION_FORMS} form refs`);
  const out: FormRef[] = [];
  for (const r of raw) {
    const ref = checkFormRef(r);
    if (!out.some((o) => sameRef(o, ref))) out.push(ref);
  }
  return out;
}

/**
 * Checks one destination as a person entered it and returns it normalised (addresses lower-cased
 * and de-duplicated, the URL serialised). A missing `id` gets a fresh one. Unknown keys, and keys
 * the provider does not take, are refused so a typo is never silently dropped.
 */
export function checkDestination(
  input: unknown,
  options: DestinationCheckOptions = {},
): FormDestination {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    return fail("a destination is an object");
  const o = input as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS.has(k)) fail(`unknown destination field "${k}"`);
  const provider = o.provider as FormProvider;
  const spec = typeof provider === "string" ? FORM_PROVIDERS[provider] : undefined;
  if (!spec || !Object.hasOwn(FORM_PROVIDERS, provider))
    return fail(`provider is one of ${Object.keys(FORM_PROVIDERS).join(", ")}`);
  for (const k of ["to", "url", "binding", "replyTo"] as const)
    if (o[k] !== undefined && !spec.fields.includes(k))
      fail(`a ${provider} destination takes no ${k}`);
  const id = o.id ?? newDestinationId();
  if (typeof id !== "string" || !DESTINATION_ID.test(id)) fail("id is a destination id");
  const label = typeof o.label === "string" ? o.label.trim() : "";
  if (label.length === 0 || label.length > 60) fail("label is 1 to 60 characters");
  const out: { -readonly [K in keyof FormDestination]: FormDestination[K] } = {
    id: id as string,
    provider,
    label,
    forms: checkForms(o.forms),
  };
  if (spec.fields.includes("to")) out.to = checkRecipients(o.to);
  if (spec.fields.includes("url")) out.url = checkDestinationUrl(o.url, spec, options);
  if (spec.fields.includes("binding")) {
    if (typeof o.binding !== "string" || !SERVICE_BINDING.test(o.binding))
      fail("binding is a service binding named FORM_<NAME>");
    out.binding = o.binding as string;
  }
  if (o.replyTo !== undefined) {
    if (typeof o.replyTo !== "string" || !FIELD_NAME.test(o.replyTo))
      fail("replyTo is a form field name");
    out.replyTo = o.replyTo as string;
  }
  return out;
}

/** Checks a site's whole list: at most five, ids unique. */
export function checkDestinations(
  input: unknown,
  options: DestinationCheckOptions = {},
): FormDestination[] {
  if (!Array.isArray(input) || input.length > MAX_DESTINATIONS)
    return fail(`destinations is a list of at most ${MAX_DESTINATIONS}`);
  const out = input.map((d) => checkDestination(d, options));
  const ids = new Set(out.map((d) => d.id));
  if (ids.size !== out.length) fail("destination ids are unique");
  return out;
}

/** The destinations a post on `form` goes to. Empty means a publish is refused (RFC-0057 §6). */
export function destinationsFor(
  destinations: readonly FormDestination[],
  form: FormRef,
): FormDestination[] {
  return destinations.filter((d) => d.forms === "all" || d.forms.some((r) => sameRef(r, form)));
}

/** Whether a destination's answer counts as delivered: any 2xx, or `302` where the preset says. */
export function isDelivered(provider: FormProvider, status: number): boolean {
  if (status >= 200 && status < 300) return true;
  return status === 302 && FORM_PROVIDERS[provider].redirectIsDelivery === true;
}
