/**
 * The delivery headers and signature (RFC-0057 §4). A signed request carries
 * `Cloudhal-Signature: t=<unix seconds>,v1=<hex HMAC-SHA-256(secret, t "." body)>`. Receivers should
 * refuse a `t` older than five minutes and drop a repeated `Cloudhal-Delivery-Id`.
 *
 * `verifyDeliverySignature` is the receiver's side: Cloudhal's tests and the sample receivers use
 * it, and a Worker receiving posts can import it.
 */

import { constantTimeEqual, hmacRaw, newCommentsId, toHex, utf8 } from "@cloudhal/comments";

export const DELIVERY_HEADERS = {
  signature: "Cloudhal-Signature",
  id: "Cloudhal-Delivery-Id",
  /** `1` on Studio's **Send a test** (RFC-0057 §7). */
  test: "Cloudhal-Test",
} as const;

/** Receivers refuse a signature older (or further ahead) than this. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

const SIGNATURE = /^t=([0-9]{1,12}),v1=([0-9a-f]{64})$/;

/** A fresh webhook signing secret: `whsec_` and 32 base-32 characters, shown to the owner once. */
export const newWebhookSecret = (): string => newCommentsId("whsec", 32);

async function mac(secret: string, t: number, body: string): Promise<string> {
  return toHex(await hmacRaw(utf8(secret), `${t}.${body}`));
}

/** The `Cloudhal-Signature` value for `body` sent at `now`. */
export async function signDelivery(secret: string, body: string, now: Date): Promise<string> {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${await mac(secret, t, body)}`;
}

/** Checks a `Cloudhal-Signature` header against the raw body, within the tolerance. */
export async function verifyDeliverySignature(input: {
  readonly secret: string;
  readonly header: string | null;
  readonly body: string;
  readonly now: Date;
  readonly toleranceSeconds?: number;
}): Promise<boolean> {
  const m = input.header && input.header.length <= 100 ? SIGNATURE.exec(input.header) : null;
  if (!m) return false;
  const t = Number(m[1]);
  const tolerance = input.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(input.now.getTime() / 1000 - t) > tolerance) return false;
  const expected = await mac(input.secret, t, input.body);
  return constantTimeEqual(utf8(expected), utf8(m[2] ?? ""));
}
