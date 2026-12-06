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
 * The part of Cloudflare's `send_email` binding (`FORMS_EMAIL`, its `allowed_destination_addresses`
 * the owner's verified recipients) a mailbox destination uses.
 */
export interface FormMailBinding {
  send(message: {
    to: string;
    from: { email: string; name?: string };
    subject: string;
    text: string;
    replyTo?: string;
    headers?: Record<string, string>;
    attachments?: { filename: string; content: string; type: string }[];
  }): Promise<unknown>;
}

/** Mail through a structured `send()` binding, one message per recipient. */
export function mailTransport(
  binding: FormMailBinding,
  from: { readonly email: string; readonly name?: string },
): NonNullable<FormTransports["email"]> {
  return async (mail: FormMail, signal: AbortSignal) => {
    for (const to of mail.to) {
      signal.throwIfAborted();
      await binding.send({
        to,
        from: { email: from.email, ...(from.name ? { name: from.name } : {}) },
        subject: mail.subject,
        text: mail.text,
        ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
        // RFC 3834: auto-responders must not answer.
        headers: { ...mail.headers, "Auto-Submitted": "auto-generated" },
        attachments: [
          {
            filename: mail.attachment.filename,
            content: mail.attachment.json,
            type: "application/json",
          },
        ],
      });
    }
  };
}
