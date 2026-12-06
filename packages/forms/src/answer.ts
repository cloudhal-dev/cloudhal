/**
 * RFC-0053 §3's answers, which never echo a submitted value: JSON posts get `201
 * {"status":"received"}` or `{error, fields?, retryAfter?}`; form posts get a `303` to the node's
 * published path (computed on the server) at `#<form id>-sent`, `-error` or `-busy`, or to the
 * Form's `redirect` path on success. Every answer is `no-store`. Worker-safe.
 */
import { safeReturnPath } from "@cloudhal/comments";
import type { FormChallengeOutcome, FormError, FormOutcome } from "./pipeline.ts";

const NO_STORE = { "cache-control": "no-store" } as const;

/** Errors a reader can wait out: the `-busy` note. Every other error is `-error`. */
const BUSY: ReadonlySet<FormError> = new Set(["rate_limited", "try_again"]);

const seeOther = (location: string, headers: Record<string, string>) =>
  new Response(null, { status: 303, headers: { ...headers, location } });

/** The answer to a `POST /__cloudhal/forms`. */
export function formResponse(outcome: FormOutcome): Response {
  if (outcome.kind === "received") {
    const to = outcome.to;
    if (outcome.form && to)
      return seeOther(
        to.redirect ? safeReturnPath(to.redirect) : `${safeReturnPath(to.path)}#${to.domId}-sent`,
        NO_STORE,
      );
    if (outcome.form) return new Response(null, { status: 204, headers: NO_STORE });
    return Response.json({ status: "received" }, { status: 201, headers: NO_STORE });
  }
  const headers: Record<string, string> = { ...NO_STORE };
  if (outcome.retryAfter !== undefined) headers["retry-after"] = String(outcome.retryAfter);
  if (outcome.status === 405) headers.allow = "POST";
  if (outcome.form && outcome.to) {
    const note = BUSY.has(outcome.error) ? "busy" : "error";
    return seeOther(`${safeReturnPath(outcome.to.path)}#${outcome.to.domId}-${note}`, headers);
  }
  if (outcome.form) return new Response(outcome.error, { status: outcome.status, headers });
  return Response.json(
    {
      error: outcome.error,
      ...(outcome.fields ? { fields: outcome.fields } : {}),
      ...(outcome.retryAfter !== undefined ? { retryAfter: outcome.retryAfter } : {}),
    },
    { status: outcome.status, headers },
  );
}

/** The answer to a `GET /__cloudhal/forms/challenge` (JSON, `no-store`). */
export function formChallengeResponse(outcome: FormChallengeOutcome): Response {
  if (outcome.kind === "challenge") return Response.json(outcome.challenge, { headers: NO_STORE });
  const headers: Record<string, string> = { ...NO_STORE };
  if (outcome.retryAfter !== undefined) headers["retry-after"] = String(outcome.retryAfter);
  if (outcome.status === 405) headers.allow = "GET";
  return Response.json({ error: outcome.error }, { status: outcome.status, headers });
}
