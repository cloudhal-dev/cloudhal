/**
 * Owner-supplied and generated secrets (RFC-0057 §3): the Turnstile secret and each webhook
 * destination's signing secret (`webhook:<destinationId>`). Each is one AES-GCM ciphertext under the
 * `secrets` key, with `secret ‖ siteId ‖ name` bound as additional data, so a ciphertext copied to
 * another site or name does not open.
 */

import { open, type Sealed, seal } from "@cloudhal/comments";
import type { FormKeyring, FormKeys } from "./keys.ts";

/** `turnstile`, or `webhook:` and a destination id. */
export const SECRET_NAME = /^(?:turnstile|webhook:dst_[0-9A-HJKMNP-TV-Z]{12})$/;
export const MAX_SECRET_LENGTH = 4096;

const secretContext = (siteId: string, name: string) => `secret\n${siteId}\n${name}`;

export const sealFormSecret = (keys: FormKeys, siteId: string, name: string, value: string) =>
  seal(keys.secrets, value, secretContext(siteId, name));

export const openFormSecret = (keys: FormKeys, siteId: string, name: string, sealed: Sealed) =>
  open(keys.secrets, sealed, secretContext(siteId, name));

/**
 * Opens a stored secret with the current key, else with the previous one (a secret sealed before
 * a rotation). Throws when neither opens it.
 */
export async function openWithKeyring(
  ring: FormKeyring,
  siteId: string,
  name: string,
  sealed: Sealed,
): Promise<string> {
  try {
    return await openFormSecret(ring.keys, siteId, name, sealed);
  } catch (e) {
    if (!ring.previous) throw e;
    return openFormSecret(ring.previous.keys, siteId, name, sealed);
  }
}
