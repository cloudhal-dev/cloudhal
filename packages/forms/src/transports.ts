/**
 * The runtime transports of `deliverForm` (RFC-0057 §3, invariant 4), built from what each runtime
 * has: an SSRF-checked POST for webhooks (`safePost` over `workersTransport()` on Cloudflare,
 * `nodeTransport()` on Node, never following a redirect), a mail binding for mailboxes, and the
 * site Worker's `FORM_<NAME>` service bindings. Worker-safe.
 */
import { type FetchTransport, safePost } from "@cloudhal/core-ts/media";
import type { FormMail, FormTransports } from "./deliver.ts";
import { SERVICE_BINDING } from "./destinations.ts";

/** Webhooks through `safePost`: the deployment's own hosts are refused. */
export function webhookTransport(
  transport: FetchTransport,
  options: { readonly blockedHosts?: readonly string[] } = {},
): NonNullable<FormTransports["webhook"]> {
  return async (url, init) => {
    const res = await safePost(url, {
      transport,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === "string" ? init.body : "",
      signal: init.signal ?? AbortSignal.timeout(5_000),
      blockedHosts: options.blockedHosts,
    });
    return new Response(res.body, { status: res.status, headers: res.headers });
  };
}

/** A service binding (`env.FORM_<NAME>`): only `fetch` is used. */
export interface FormServiceBinding {
  fetch(request: Request): Promise<Response>;
}

/** `FORM_<NAME>` bindings from the Worker's env; any other name is no transport. */
export function serviceTransport(
  env: Readonly<Record<string, unknown>>,
): NonNullable<FormTransports["service"]> {
  return async (name, request) => {
    const binding = SERVICE_BINDING.test(name) ? env[name] : undefined;
    if (!binding || typeof (binding as FormServiceBinding).fetch !== "function")
      throw new Error("no such service binding");
    return (binding as FormServiceBinding).fetch(request);
  };
}

/**
 * The part of Cloudflare's Email Service `send_email` binding (`env.FORMS_EMAIL.send(…)`) a mailbox
 * destination uses, as the binding documents it
 * (https://developers.cloudflare.com/email-service/api/send-emails/workers-api/): `replyTo` in
 * camel case; an attachment's `content` a base64 string (or bytes), its MIME `type` and its
 * `disposition`; custom headers only from Email Service's allowlist or named `X-…`, else the whole
 * send is refused (`E_HEADER_NOT_ALLOWED`). `from` is a plain address, or an object with a name: one
 * without a name is a `TypeError` in production, whatever those docs say (#957). The self-host SMTP
 * sender takes the same message.
 */
export interface FormMailBinding {
  send(message: {
    to: string;
    from: string | { email: string; name: string };
    subject: string;
    text: string;
    replyTo?: string;
    headers?: Record<string, string>;
    attachments?: {
      filename: string;
      content: string;
      type: string;
      disposition: "attachment";
    }[];
  }): Promise<unknown>;
}

/** UTF-8 text as base64, in chunks (a 64 KiB document never spreads past the call-stack limit). */
export function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * The delivery headers as mail headers: Email Service takes custom headers only as `X-…` (or from
 * its allowlist, where `Auto-Submitted` is), so `Cloudhal-Delivery-Id` goes as
 * `X-Cloudhal-Delivery-Id`. Webhooks keep the unprefixed names.
 */
export function mailHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers))
    out[/^x-/i.test(name) ? name : `X-${name}`] = value;
  // RFC 3834: auto-responders must not answer.
  out["Auto-Submitted"] = "auto-generated";
  return out;
}

/** Mail through a structured `send()` binding, one message per recipient. */
export function mailTransport(
  binding: FormMailBinding,
  from: { readonly email: string; readonly name?: string },
): NonNullable<FormTransports["email"]> {
  return async (mail: FormMail, signal: AbortSignal) => {
    const content = base64Utf8(mail.attachment.json);
    for (const to of mail.to) {
      signal.throwIfAborted();
      await binding.send({
        to,
        from: from.name ? { email: from.email, name: from.name } : from.email,
        subject: mail.subject,
        text: mail.text,
        ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
        headers: mailHeaders(mail.headers),
        attachments: [
          {
            filename: mail.attachment.filename,
            content,
            type: "application/json",
            disposition: "attachment",
          },
        ],
      });
    }
  };
}
