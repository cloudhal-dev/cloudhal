/**
 * RFC-0057 §8 (P8c): what the reader sees and receives around a newsletter confirmation, in the
 * signup's language (the Form's page locale, kit words):
 * - the mail: plain text, the kit's words and the link, never an answer the reader gave (the
 *   address it goes to is the one they typed);
 * - the pages `GET` and `POST /__cloudhal/forms/confirm` answer: one small self-contained document
 *   (inline style, no script, `form-action 'self'`), with a button on `GET` that posts the token
 *   back, so a mail scanner that fetches the link confirms nothing.
 * Worker-safe.
 */
import type { ConfirmMail, ConfirmOutcome } from "@cloudhal/forms";
import { FORMS_CONFIRM_PATH } from "@cloudhal/forms";
import { fill, kitStrings } from "./kit-words.ts";
import { escapeHtml } from "./status-html.ts";
import { statusDirection } from "./status-page.ts";

/** The page's own policy: inline style, a post to this site, nothing else. */
export const CONFIRM_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** A mail the runtime sends through `FORMS_CONFIRM_EMAIL` (or prints, in `cloudhal dev`). */
export interface ConfirmMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  /** The link alone, for a local server that prints it. */
  readonly link: string;
}

/** Folds what goes into a header: no CR or LF from a site name. */
const oneLine = (s: string) => s.replaceAll("\r", " ").replaceAll("\n", " ").trim();

/** The confirmation mail for a newsletter signup on `origin`. */
export function confirmMessage(
  mail: ConfirmMail,
  origin: string,
  siteName: string,
): ConfirmMessage {
  const words = kitStrings(mail.doc.locale ?? "en");
  const site = oneLine(siteName);
  const link = `${origin}${FORMS_CONFIRM_PATH}?t=${encodeURIComponent(mail.token)}`;
  return {
    to: mail.to,
    subject: oneLine(fill(words.formConfirmSubject, { site })),
    text: `${fill(words.formConfirmMail, { site })}\n\n${link}\n\n${words.formConfirmIgnore}\n`,
    link,
  };
}

const CSS =
  ":root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}" +
  "body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem}" +
  "main{max-inline-size:32rem;padding-block:2rem;padding-inline:1.75rem;border-radius:.75rem;" +
  "border:1px solid color-mix(in srgb,currentColor 15%,transparent)}" +
  "h1{margin:0 0 .75rem;font-size:1.5rem;line-height:1.25}p{margin:0 0 1rem}" +
  "button{font:inherit;padding-block:.5rem;padding-inline:1.25rem;border-radius:.375rem;" +
  "border:0;background:#2563eb;color:#fff;cursor:pointer}";

/** The page for a confirm outcome, with its headers (`no-store`, the page's CSP). */
export function confirmPage(
  outcome: ConfirmOutcome,
  input: { readonly locale: string; readonly siteName: string; readonly method?: string },
): Response {
  const locale = outcome.kind === "error" ? input.locale : (outcome.doc.locale ?? input.locale);
  const w = kitStrings(locale);
  const site = escapeHtml(input.siteName);
  let body: string;
  if (outcome.kind === "ask")
    body = `<p>${fill(escapeHtml(w.formConfirmAsk), { site })}</p><form method="post" action="${FORMS_CONFIRM_PATH}"><input type="hidden" name="t" value="${escapeHtml(outcome.token)}"><button type="submit">${escapeHtml(w.formConfirmButton)}</button></form>`;
  else if (outcome.kind === "done") body = `<p role="status">${escapeHtml(w.formConfirmDone)}</p>`;
  else {
    const text =
      outcome.error === "expired"
        ? w.formConfirmExpired
        : outcome.error === "invalid"
          ? w.formConfirmInvalid
          : w.formConfirmFailed;
    body = `<p role="alert">${escapeHtml(text)}</p>`;
  }
  const title = escapeHtml(w.formConfirmTitle);
  const html = `<!doctype html><html lang="${escapeHtml(locale)}" dir="${statusDirection(locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${CSS}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": CONFIRM_CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
  });
  if (outcome.kind === "error" && outcome.retryAfter !== undefined)
    headers.set("retry-after", String(outcome.retryAfter));
  if (outcome.kind === "error" && outcome.status === 405) headers.set("allow", "GET, POST");
  const status = outcome.kind === "error" ? outcome.status : 200;
  return new Response(input.method === "HEAD" ? null : html, { status, headers });
}
