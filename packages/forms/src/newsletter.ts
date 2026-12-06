/**
 * RFC-0057 §8 (stage C, P8c): a newsletter signup stays inactive until the reader confirms it.
 *
 * - `POST /__cloudhal/forms` for a `newsletter` Form needs the platform's consent box
 *   (`_consent`), then mails the reader a confirmation link (`confirm.ts`'s sealed token) instead
 *   of delivering. Nothing reaches a destination yet, and nothing is written.
 * - `GET /__cloudhal/forms/confirm?t=<token>` only reads the token and asks (a page with a button),
 *   so a mail scanner that fetches the link confirms nothing.
 * - `POST /__cloudhal/forms/confirm` (same origin, `t` in the body) checks the token and delivers
 *   the document to the destinations that take its Form, as they are set now; a token already
 *   confirmed in this isolate answers "done" again without a second delivery.
 *
 * Worker-safe; the runtime writes the mail and the pages in the reader's language.
 */
import { isSameOrigin } from "@cloudhal/comments";
import type { FormSubmission } from "@cloudhal/core-contracts";
import {
  CONFIRM_TTL_S,
  confirmationAddress,
  MAX_CONFIRM_TOKEN,
  openConfirmation,
  sealConfirmation,
} from "./confirm.ts";
import { allDelivered, deliverForm } from "./deliver.ts";
import { destinationsFor } from "./destinations.ts";
import type { FormKeyring } from "./keys.ts";
import type { FormPipelineDeps } from "./pipeline.ts";
import type { RawAnswer } from "./values.ts";

/** The confirmation mail the runtime words and sends (to the address the reader typed). */
export interface ConfirmMail {
  readonly to: string;
  /** The token for `FORMS_CONFIRM_PATH?t=`. */
  readonly token: string;
  /** For the mail's language and the Form's page; its values are not to be put in the mail. */
  readonly doc: FormSubmission;
}

/** What a runtime needs for newsletter Forms; without it a newsletter post answers 503. */
export interface FormConfirmDeps {
  readonly keyring: FormKeyring;
  readonly mail: (message: ConfirmMail) => Promise<void>;
}

/** The platform's consent box was ticked (`_consent`: a checkbox posts `1`, JSON `true`). */
export const consentGiven = (v: RawAnswer): boolean =>
  v === true || v === "1" || v === "on" || v === "true";

export type ConfirmAsk = "sent" | "no_destination" | "unavailable" | "failed";

/** Mails the confirmation link for a checked newsletter document; delivers nothing. */
export async function askConfirmation(
  deps: Pick<FormPipelineDeps, "confirm" | "log" | "now">,
  doc: FormSubmission,
  destinations: Parameters<typeof destinationsFor>[0],
): Promise<ConfirmAsk> {
  const to = confirmationAddress(doc);
  if (!deps.confirm || !to) {
    deps.log?.({ code: "confirm_unavailable" });
    return "unavailable";
  }
  if (destinationsFor(destinations, doc.form).length === 0) {
    deps.log?.({ code: "no_destination" });
    return "no_destination";
  }
  try {
    const token = await sealConfirmation(deps.confirm.keyring, doc, deps.now());
    await deps.confirm.mail({ to, token, doc });
    return "sent";
  } catch {
    deps.log?.({ code: "confirm_mail_failed" });
    return "failed";
  }
}

export type ConfirmOutcome =
  /** `GET`: the token opens; ask the reader to press the button (it is posted back). */
  | { readonly kind: "ask"; readonly token: string; readonly doc: FormSubmission }
  /** Delivered now, or already confirmed in this isolate. */
  | { readonly kind: "done"; readonly doc: FormSubmission }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly error:
        | "invalid"
        | "expired"
        | "not_found"
        | "forbidden"
        | "method_not_allowed"
        | "rate_limited"
        | "not_delivered";
      readonly doc?: FormSubmission;
      readonly retryAfter?: number;
    };

/** The token a confirm request carries: the query on `GET`, the urlencoded body on `POST`. */
async function tokenOf(request: Request): Promise<string | null> {
  if (request.method === "GET") return new URL(request.url).searchParams.get("t");
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_CONFIRM_TOKEN + 64) return null;
  const text = await request.text();
  if (text.length > MAX_CONFIRM_TOKEN + 64) return null;
  return new URLSearchParams(text).get("t");
}

/** `GET` and `POST /__cloudhal/forms/confirm`. */
export async function handleFormConfirm(
  request: Request,
  deps: FormPipelineDeps,
): Promise<ConfirmOutcome> {
  if (request.method !== "GET" && request.method !== "POST")
    return { kind: "error", status: 405, error: "method_not_allowed" };
  const settings = await deps.settings().catch(() => null);
  if (!settings?.enabled || !deps.confirm)
    return { kind: "error", status: 404, error: "not_found" };
  if (request.method === "POST" && !isSameOrigin(request, deps.hosts))
    return { kind: "error", status: 403, error: "forbidden" };
  const now = deps.now();
  const token = await tokenOf(request);
  const read = await openConfirmation(deps.confirm.keyring, deps.siteId, token, now);
  if (!read.ok)
    return { kind: "error", status: read.error === "expired" ? 410 : 400, error: read.error };
  const { doc } = read;
  if (deps.replay.has(doc.id, now)) return { kind: "done", doc };
  if (request.method === "GET") return { kind: "ask", token: token as string, doc };
  const clientKey = await deps.limiter.clientKey(deps.clientAddress);
  if (!deps.limiter.allowSubmission(clientKey))
    return {
      kind: "error",
      status: 429,
      error: "rate_limited",
      doc,
      retryAfter: deps.limiter.retryAfterS(),
    };
  const destinations = destinationsFor(settings.destinations, doc.form);
  if (destinations.length === 0) {
    deps.log?.({ code: "no_destination" });
    return { kind: "error", status: 502, error: "not_delivered", doc };
  }
  const results = await deliverForm(doc, destinations, { ...deps.delivery, now: deps.now });
  for (const r of results)
    if (r.code !== "delivered") deps.log?.({ code: r.code, destinationId: r.destinationId });
  if (!allDelivered(results)) return { kind: "error", status: 502, error: "not_delivered", doc };
  deps.replay.add(
    doc.id,
    Math.min(read.expiresS, Math.floor(now.getTime() / 1000) + CONFIRM_TTL_S),
  );
  return { kind: "done", doc };
}
