/**
 * RFC-0057 §3–§5 steps 11–12: a checked post goes to every destination whose `forms` names its
 * Form, in parallel, each with its own 5 s timeout and 10 s for all of them. Nothing is written,
 * and a failure is reported by code and destination id only, never with a value (invariant 1).
 *
 * The transports come from the runtime: `webhook` is the SSRF-safe fetch (`workersTransport()` on
 * Cloudflare, `nodeTransport()` on Node) and must not follow redirects; `email` sends to the
 * destination's verified recipients (`FORMS_EMAIL` or the SMTP sender); `service` calls a
 * `FORM_<NAME>` binding. A runtime without one answers `no_transport` for those destinations.
 * Worker-safe.
 */
import type { FormSubmission, FormValue } from "@cloudhal/core-contracts";
import {
  FORM_PROVIDERS,
  type FormDestination,
  isDelivered,
  webhookSecretName,
} from "./destinations.ts";
import { DELIVERY_HEADERS, signDelivery } from "./signature.ts";

/** A mail a `mailbox` destination sends: verified recipients only (invariant 5). */
export interface FormMail {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
  /** A Form field's email answer, when the owner opted in (`replyTo`); CR and LF never in it. */
  readonly replyTo?: string;
  /** The JSON document, attached as `<id>.json`. */
  readonly attachment: { readonly filename: string; readonly json: string };
  /** The `Cloudhal-Delivery-Id` (and `Cloudhal-Test`) headers. */
  readonly headers: Readonly<Record<string, string>>;
}

export interface FormTransports {
  /** An SSRF-safe fetch that never follows a redirect (`redirect: "manual"`). */
  readonly webhook?: (url: string, init: RequestInit) => Promise<Response>;
  readonly email?: (mail: FormMail, signal: AbortSignal) => Promise<void>;
  readonly service?: (binding: string, request: Request) => Promise<Response>;
}

export type DeliveryCode =
  | "delivered"
  | "refused"
  | "timeout"
  | "failed"
  | "no_transport"
  | "no_secret";

export interface DeliveryResult {
  readonly destinationId: string;
  readonly code: DeliveryCode;
  /** The status the destination answered, when it answered. */
  readonly status?: number;
}

export const DELIVERY_TIMEOUT_MS = 5_000;
export const DELIVERY_TOTAL_MS = 10_000;

export interface DeliverOptions {
  readonly transports: FormTransports;
  /** A destination's opened webhook secret (`webhook:<id>`), or `null` when none is stored. */
  readonly secret: (name: string) => Promise<string | null>;
  readonly now: () => Date;
  /** **Send a test** (RFC-0057 §7): adds `Cloudhal-Test: 1`. */
  readonly test?: boolean;
  readonly timeoutMs?: number;
  readonly totalMs?: number;
}

/** One answer as plain text: choices joined, flags as yes/no. */
function plain(v: FormValue): string {
  if (v.kind === "choices") return v.values.join(", ");
  if (v.kind === "flag") return v.value ? "yes" : "no";
  return String(v.value);
}

/** The urlencoded body of a `form-endpoint`: field names as keys, each choice as its own pair. */
export function formEndpointBody(doc: FormSubmission): string {
  const body = new URLSearchParams();
  for (const v of doc.values) {
    if (v.kind === "choices") for (const c of v.values) body.append(v.name, c);
    else body.append(v.name, plain(v));
  }
  return body.toString();
}

/** A mail's text: one `Label: answer` block per value, then where it came from. */
export function mailText(doc: FormSubmission): string {
  const lines = doc.values.map((v) => `${v.label}:\n${plain(v)}\n`);
  const where = doc.page ? `${doc.page.title ? `${doc.page.title} ` : ""}(${doc.page.path})` : "";
  return [
    ...lines,
    `—`,
    `Form: ${doc.purpose}${where ? ` on ${where}` : ""}`,
    `Id: ${doc.id}`,
  ].join("\n");
}

/** `Reply-To` from the opted-in field: an email answer only, never with CR or LF (invariant 5). */
function replyToOf(doc: FormSubmission, field: string | undefined): string | undefined {
  if (!field) return undefined;
  const v = doc.values.find((x) => x.name === field);
  if (v?.kind !== "personal" || v.type !== "email") return undefined;
  return /[\r\n]/.test(v.value) ? undefined : v.value;
}

const headersOf = (doc: FormSubmission, test: boolean): Record<string, string> => ({
  [DELIVERY_HEADERS.id]: doc.id,
  ...(test ? { [DELIVERY_HEADERS.test]: "1" } : {}),
});

const withTimeout = <T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  outer: AbortSignal,
): Promise<T> => work(AbortSignal.any([AbortSignal.timeout(ms), outer]));

type One = DeliverOptions & { readonly signal: AbortSignal; readonly json: string };

const oneLine = (s: string): string => s.replaceAll("\r", " ").replaceAll("\n", " ");

async function deliverMail(
  doc: FormSubmission,
  d: FormDestination,
  o: One,
): Promise<DeliveryResult> {
  const send = o.transports.email;
  if (!send || !d.to?.length) return { destinationId: d.id, code: "no_transport" };
  const replyTo = replyToOf(doc, d.replyTo);
  const mail: FormMail = {
    to: d.to,
    subject: oneLine(`${o.test ? "[Test] " : ""}${doc.page?.title ?? "Form"}: ${doc.purpose}`),
    text: mailText(doc),
    ...(replyTo ? { replyTo } : {}),
    attachment: { filename: `${doc.id}.json`, json: o.json },
    headers: headersOf(doc, o.test === true),
  };
  await withTimeout((signal) => send(mail, signal), o.timeoutMs ?? DELIVERY_TIMEOUT_MS, o.signal);
  return { destinationId: d.id, code: "delivered" };
}

/** The webhook or service request, or `undefined` when the runtime has no such transport. */
function sender(
  d: FormDestination,
  o: One,
): ((init: RequestInit & { signal: AbortSignal }) => Promise<Response>) | undefined {
  const { webhook, service } = o.transports;
  if (FORM_PROVIDERS[d.provider].transport === "service") {
    const binding = d.binding;
    if (!service || !binding) return undefined;
    return (init) => service(binding, new Request("https://form.internal/", init));
  }
  const url = d.url;
  if (!webhook || !url) return undefined;
  return (init) => webhook(url, { ...init, redirect: "manual" });
}

async function deliverHttp(
  doc: FormSubmission,
  d: FormDestination,
  o: One,
): Promise<DeliveryResult> {
  const spec = FORM_PROVIDERS[d.provider];
  const send = sender(d, o);
  if (!send) return { destinationId: d.id, code: "no_transport" };
  const form = spec.body === "form";
  const body = form ? formEndpointBody(doc) : o.json;
  const headers: Record<string, string> = {
    ...headersOf(doc, o.test === true),
    "content-type": form ? "application/x-www-form-urlencoded" : "application/json",
  };
  if (spec.signed) {
    const secret = await o.secret(webhookSecretName(d.id));
    if (!secret) return { destinationId: d.id, code: "no_secret" };
    headers[DELIVERY_HEADERS.signature] = await signDelivery(secret, body, o.now());
  }
  const res = await withTimeout(
    (signal) => send({ method: "POST", headers, body, signal }),
    o.timeoutMs ?? DELIVERY_TIMEOUT_MS,
    o.signal,
  );
  // the answer's body is never read: it may echo the post
  await res.body?.cancel().catch(() => {});
  return {
    destinationId: d.id,
    code: isDelivered(d.provider, res.status) ? "delivered" : "refused",
    status: res.status,
  };
}

const deliverOne = (doc: FormSubmission, d: FormDestination, o: One): Promise<DeliveryResult> =>
  FORM_PROVIDERS[d.provider].transport === "email"
    ? deliverMail(doc, d, o)
    : deliverHttp(doc, d, o);

const failure = (e: unknown): DeliveryCode =>
  e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError")
    ? "timeout"
    : "failed";

/**
 * Sends `doc` to each of `destinations` (the caller picked them with `destinationsFor`). Settles
 * within `totalMs`; every destination gets a result.
 */
export async function deliverForm(
  doc: FormSubmission,
  destinations: readonly FormDestination[],
  options: DeliverOptions,
): Promise<DeliveryResult[]> {
  const signal = AbortSignal.timeout(options.totalMs ?? DELIVERY_TOTAL_MS);
  const json = JSON.stringify(doc);
  return Promise.all(
    destinations.map((d) =>
      deliverOne(doc, d, { ...options, signal, json }).catch(
        (e: unknown): DeliveryResult => ({ destinationId: d.id, code: failure(e) }),
      ),
    ),
  );
}

/** Whether every destination took the post (RFC-0057 §5 step 12; partial counts as not). */
export const allDelivered = (results: readonly DeliveryResult[]): boolean =>
  results.length > 0 && results.every((r) => r.code === "delivered");
