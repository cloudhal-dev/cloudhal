/**
 * RFC-0057 §8: newsletter double opt-in without a table. A newsletter post is not delivered; the
 * reader is mailed a link whose token holds the whole document, sealed:
 *
 *   `c1.<keyVersion>.<iv>.<ciphertext>.<mac>`
 *
 * - the document and its expiry (48 hours) are AES-GCM sealed under the `secrets` key with
 *   `confirm ‖ siteId` as additional data, so the reader's answers never travel in the clear and a
 *   token minted for one site does not open on another;
 * - the MAC is HMAC-SHA-256 under `K_webhook` over everything before it, truncated to 128 bits,
 *   checked in constant time before anything is opened.
 *
 * Nothing is written: the token is the only copy, in the reader's own mailbox. Opening it again
 * after a confirmation would deliver again; the runtime's replay cache and the document `id`
 * (also the `Cloudhal-Delivery-Id`) let it and the receiver drop a repeat. Worker-safe.
 */
import {
  constantTimeEqual,
  fromBase64Url,
  hmac,
  open,
  seal,
  toBase64Url,
  utf8,
} from "@cloudhal/comments";
import { type FormSubmission, isValid } from "@cloudhal/core-contracts";
import type { FormKeyring, FormKeys } from "./keys.ts";

/** `GET` shows the page with the button; `POST` confirms (mail scanners only fetch). */
export const FORMS_CONFIRM_PATH = "/__cloudhal/forms/confirm";
/** How long a confirmation link opens. */
export const CONFIRM_TTL_S = 48 * 60 * 60;
/** A token longer than this is refused unread (a newsletter Form holds at most four fields). */
export const MAX_CONFIRM_TOKEN = 8192;

const PREFIX = "c1";
const MAC_BYTES = 16;
const context = (siteId: string) => `confirm\n${siteId}`;

interface Payload {
  readonly exp: number;
  readonly doc: FormSubmission;
}

async function mac(keys: FormKeys, body: string): Promise<Uint8Array> {
  return (await hmac(keys.webhook, utf8(body))).slice(0, MAC_BYTES);
}

/** The token for a newsletter document, valid for `CONFIRM_TTL_S` from `now`. */
export async function sealConfirmation(
  ring: FormKeyring,
  doc: FormSubmission,
  now: Date,
): Promise<string> {
  const payload: Payload = { exp: Math.floor(now.getTime() / 1000) + CONFIRM_TTL_S, doc };
  const sealed = await seal(ring.keys.secrets, JSON.stringify(payload), context(doc.siteId));
  const body = `${PREFIX}.${ring.version}.${sealed.iv}.${sealed.ciphertext}`;
  return `${body}.${toBase64Url(await mac(ring.keys, body))}`;
}

export type ConfirmationRead =
  | { readonly ok: true; readonly doc: FormSubmission; readonly expiresS: number }
  | { readonly ok: false; readonly error: "invalid" | "expired" };

const INVALID = { ok: false, error: "invalid" } as const;

function keysFor(ring: FormKeyring, version: string): FormKeys | undefined {
  if (version === String(ring.version)) return ring.keys;
  if (ring.previous && version === String(ring.previous.version)) return ring.previous.keys;
  return undefined;
}

/**
 * Opens a confirmation token of `siteId`: the MAC first, then the seal, then the expiry and the
 * document's own checks (the contract, this site, a newsletter). Never throws.
 */
export async function openConfirmation(
  ring: FormKeyring,
  siteId: string,
  token: string | null | undefined,
  now: Date,
): Promise<ConfirmationRead> {
  if (typeof token !== "string" || token.length > MAX_CONFIRM_TOKEN) return INVALID;
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== PREFIX) return INVALID;
  const [, version, iv, ciphertext, sent] = parts as [string, string, string, string, string];
  const keys = keysFor(ring, version);
  const given = fromBase64Url(sent);
  if (!keys || !given || given.length !== MAC_BYTES) return INVALID;
  const body = token.slice(0, token.length - sent.length - 1);
  if (!constantTimeEqual(await mac(keys, body), given)) return INVALID;
  let payload: Payload;
  try {
    payload = JSON.parse(await open(keys.secrets, { iv, ciphertext }, context(siteId))) as Payload;
  } catch {
    return INVALID;
  }
  const doc = payload?.doc;
  if (
    typeof payload?.exp !== "number" ||
    !isValid("form-submission", doc) ||
    doc.siteId !== siteId ||
    doc.purpose !== "newsletter"
  )
    return INVALID;
  if (payload.exp * 1000 <= now.getTime()) return { ok: false, error: "expired" };
  return { ok: true, doc, expiresS: payload.exp };
}

/** The reader's address a newsletter document is confirmed through: its one email answer. */
export function confirmationAddress(doc: FormSubmission): string | undefined {
  const email = doc.values.find((v) => v.kind === "personal" && v.type === "email");
  return email?.kind === "personal" ? email.value : undefined;
}
